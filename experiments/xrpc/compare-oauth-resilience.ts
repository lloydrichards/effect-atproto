import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import {
  Array as Arr,
  Cause,
  Console,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Ref,
  Stream,
} from "effect";
import {
  MissingNonce,
  NonceRequired,
  proofNonceHeader,
  SessionBlocked,
  TokenSaveFailed,
} from "./fake-oauth.js";
import {
  blobReply,
  bytes,
  failure,
  fixture,
  initial,
  labelPage,
  operations,
  rejectToken,
  requireNonce,
  type Side,
} from "./oauth-fixtures.js";

const rotatedPair = {
  access_token: "fake-access-1",
  refresh_token: "fake-refresh-1",
};

const separateNonces = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  let accepted = "DPoP fake-access-1";
  let issuerNonce = "issuer-1";
  const { session, pdsCalls, tokenCalls, grants } = yield* fixture(
    ({ request }) =>
      Effect.sync(() => {
        const nonce = request.headers[proofNonceHeader];
        if (nonce === undefined) return requireNonce("pds", "pds-1");
        if (request.headers["authorization"] !== accepted) {
          const rejection = rejectToken(true);
          rejection.headers.set("dpop-nonce", "pds-2");
          return rejection;
        }
        strictEqual(nonce, "pds-2");
        return Response.json(labelPage, { headers: { "dpop-nonce": "pds-3" } });
      }),
    {
      issuer: Effect.fnUntraced(function* ({ request }, rotate) {
        const nonce = request.headers[proofNonceHeader];
        if (nonce === undefined) return requireNonce("issuer", issuerNonce);
        strictEqual(nonce, issuerNonce);
        const response = yield* rotate;
        issuerNonce = "issuer-2";
        response.headers.set("dpop-nonce", issuerNonce);
        return response;
      }),
    },
  );
  deepStrictEqual(yield* session.run("read", call.labels), labelPage);
  deepStrictEqual(
    Arr.map(pdsCalls, ({ request }) => request.headers[proofNonceHeader]),
    [undefined, "pds-1", "pds-2"],
  );
  deepStrictEqual(
    Arr.map(tokenCalls, ({ request }) => request.headers[proofNonceHeader]),
    [undefined, "issuer-1"],
  );
  deepStrictEqual(tokenCalls[0]?.body, tokenCalls[1]?.body);
  deepStrictEqual(grants, ["fake-refresh-0"]);

  accepted = "DPoP fake-access-2";
  deepStrictEqual(yield* session.run("read", call.labels), labelPage);
  strictEqual(pdsCalls[3]?.request.headers[proofNonceHeader], "pds-3");
  strictEqual(tokenCalls[2]?.request.headers[proofNonceHeader], "issuer-2");
  deepStrictEqual(grants, ["fake-refresh-0", "fake-refresh-1"]);
  yield* Console.log(
    `${side}: PDS and issuer nonce challenges replay independently, including nonces delivered on success.`,
  );
});

const nonceStops = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  for (const scenario of [
    "pds-missing",
    "pds-repeats",
    "issuer-missing",
    "issuer-repeats",
  ] as const) {
    const { session, pdsCalls, tokenCalls, grants } = yield* fixture(
      () =>
        Effect.sync(() => {
          if (scenario === "pds-missing") {
            const response = requireNonce("pds", "discarded");
            response.headers.delete("dpop-nonce");
            return response;
          }
          return scenario === "pds-repeats"
            ? requireNonce("pds", "pds-new")
            : rejectToken(true);
        }),
      {
        omitResourceNonce: scenario === "pds-missing",
        omitIssuerNonce: scenario === "issuer-missing",
        issuer: (_call, rotate) =>
          scenario === "issuer-repeats"
            ? Effect.succeed(requireNonce("issuer", "issuer-new"))
            : rotate,
      },
    );
    const error = failure(yield* Effect.exit(session.run("read", call.labels)));
    if (scenario === "pds-missing" || scenario === "issuer-missing") {
      ok(error instanceof MissingNonce);
      strictEqual(pdsCalls.length, 1);
      strictEqual(tokenCalls.length, scenario === "issuer-missing" ? 1 : 0);
    } else {
      ok(error instanceof NonceRequired);
      strictEqual(pdsCalls.length, scenario === "pds-repeats" ? 2 : 1);
      strictEqual(tokenCalls.length, scenario === "issuer-repeats" ? 2 : 0);
    }
    if (scenario === "issuer-missing") {
      deepStrictEqual(grants, ["fake-refresh-0"]);
      const blocked = failure(
        yield* Effect.exit(session.run("read", call.labels)),
      );
      ok(blocked instanceof SessionBlocked);
      strictEqual(blocked.reason, "refresh-unconfirmed");
      strictEqual(pdsCalls.length, 1);
    } else {
      deepStrictEqual(grants, []);
    }
  }
  yield* Console.log(
    `${side}: a missing nonce rejects the response, and repeated challenges stop after one nonce retry per server.`,
  );
});

const uploadNonce = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  for (const fresh of [true, false]) {
    let opened = 0;
    const makeBody = () => {
      let used = false;
      return Stream.unwrap(
        Effect.sync(() => {
          strictEqual(used, false);
          used = true;
          opened++;
          return Stream.succeed(bytes);
        }),
      );
    };
    const oneShot = makeBody();
    const { session, pdsCalls, tokenCalls } = yield* fixture(({ request }) =>
      Effect.succeed(
        request.headers[proofNonceHeader] === "pds-upload"
          ? Response.json(blobReply)
          : requireNonce("pds", "pds-upload"),
      ),
    );
    const result = yield* Effect.exit(
      session.run(
        fresh ? "auth-rejection" : "never",
        call.upload(fresh ? makeBody : () => oneShot),
      ),
    );
    if (fresh) {
      ok(Exit.isSuccess(result));
      deepStrictEqual(result.value, blobReply);
    } else {
      ok(failure(result) instanceof NonceRequired);
    }
    strictEqual(opened, fresh ? 2 : 1);
    strictEqual(pdsCalls.length, opened);
    strictEqual(tokenCalls.length, 0);
    for (const attempt of pdsCalls) deepStrictEqual(attempt.body, bytes);
  }
  yield* Console.log(
    `${side}: a PDS nonce retry opens a fresh upload body, while a one-shot upload stops.`,
  );
});

function interrupted<A, E>(exit: Exit.Exit<A, E>) {
  ok(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
}

const interruptExchange = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  const acceptedGrant = yield* Deferred.make<void>();
  const waiterSent = yield* Deferred.make<void>();
  let expiredRequests = 0;
  const { session, pdsCalls, tokenCalls, grants } = yield* fixture(
    () =>
      Effect.gen(function* () {
        expiredRequests++;
        if (expiredRequests === 2)
          yield* Deferred.succeed(waiterSent, undefined);
        return rejectToken(true);
      }),
    {
      issuer: Effect.fnUntraced(function* (_call, rotate) {
        yield* rotate;
        yield* Deferred.succeed(acceptedGrant, undefined);
        return yield* Effect.never;
      }),
    },
  );
  const owner = yield* session.run("read", call.labels).pipe(Effect.forkChild);
  yield* Deferred.await(acceptedGrant);
  const waiter = yield* session.run("read", call.labels).pipe(Effect.forkChild);
  yield* Deferred.await(waiterSent);
  yield* Fiber.interrupt(owner);
  interrupted(yield* Fiber.await(owner));
  strictEqual(tokenCalls[0]?.signal.aborted, true);
  for (const exit of [
    yield* Fiber.await(waiter),
    yield* Effect.exit(session.run("read", call.labels)),
  ]) {
    const blocked = failure(exit);
    ok(blocked instanceof SessionBlocked);
    strictEqual(blocked.reason, "refresh-unconfirmed");
  }
  deepStrictEqual(grants, ["fake-refresh-0"]);
  strictEqual(tokenCalls.length, 1);
  strictEqual(pdsCalls.length, 2);
  yield* Console.log(
    `${side}: interrupted exchange with an uncertain grant outcome blocks waiters and future calls without resubmitting.`,
  );
});

const interruptSave = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  const saving = yield* Deferred.make<void>();
  const releaseSave = yield* Deferred.make<void>();
  const persisted = yield* Ref.make(initial);
  const { session, pdsCalls, tokenCalls } = yield* fixture(
    ({ request }) =>
      Effect.succeed(
        request.headers["authorization"] === "DPoP fake-access-1"
          ? Response.json(labelPage)
          : rejectToken(true),
      ),
    {
      saveRotated: Effect.fnUntraced(function* (pair) {
        deepStrictEqual(pair, rotatedPair);
        yield* Deferred.succeed(saving, undefined);
        yield* Deferred.await(releaseSave);
        yield* Ref.set(persisted, pair);
      }),
    },
  );
  const owner = yield* session.run("read", call.labels).pipe(Effect.forkChild);
  yield* Effect.gen(function* () {
    yield* Deferred.await(saving);
    const interruptFinished = yield* Deferred.make<void>();
    yield* Fiber.interrupt(owner).pipe(
      Effect.tap(() => Deferred.succeed(interruptFinished, undefined)),
      Effect.forkChild({ startImmediately: true }),
    );
    strictEqual(yield* Deferred.isDone(interruptFinished), false);
    deepStrictEqual(yield* Ref.get(persisted), initial);
    strictEqual(pdsCalls.length, 1);
  }).pipe(Effect.ensuring(Deferred.succeed(releaseSave, undefined)));
  interrupted(yield* Fiber.await(owner));
  deepStrictEqual(yield* Ref.get(persisted), rotatedPair);
  strictEqual(pdsCalls.length, 1);
  deepStrictEqual(yield* session.run("read", call.labels), labelPage);
  strictEqual(
    pdsCalls[1]?.request.headers["authorization"],
    "DPoP fake-access-1",
  );
  strictEqual(tokenCalls.length, 1);
  yield* Console.log(
    `${side}: interruption during save allows the known pair to commit, and the interrupted caller sends no replay.`,
  );
});

const failedSave = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  for (const committed of [false, true]) {
    const persisted = yield* Ref.make(initial);
    let saves = 0;
    const { session, pdsCalls, tokenCalls, grants } = yield* fixture(
      () => Effect.succeed(rejectToken(true)),
      {
        saveRotated: Effect.fnUntraced(function* (pair) {
          deepStrictEqual(pair, rotatedPair);
          saves++;
          strictEqual(yield* Ref.get(persisted), initial);
          if (committed) yield* Ref.set(persisted, pair);
          return yield* new TokenSaveFailed();
        }),
      },
    );
    ok(
      failure(yield* Effect.exit(session.run("read", call.labels))) instanceof
        TokenSaveFailed,
    );
    const blocked = failure(
      yield* Effect.exit(session.run("read", call.labels)),
    );
    ok(blocked instanceof SessionBlocked);
    strictEqual(blocked.reason, "save-failed");
    strictEqual(saves, 1);
    deepStrictEqual(grants, ["fake-refresh-0"]);
    strictEqual(tokenCalls.length, 1);
    strictEqual(pdsCalls.length, 1);
    deepStrictEqual(
      yield* Ref.get(persisted),
      committed ? rotatedPair : initial,
    );
  }
  yield* Console.log(
    `${side}: save errors before or after the store writes block this session without publishing the pair.`,
  );
});

const program = Effect.gen(function* () {
  for (const side of ["direct", "generated"] as const) {
    yield* separateNonces(side);
    yield* nonceStops(side);
    yield* uploadNonce(side);
    yield* interruptExchange(side);
    yield* interruptSave(side);
    yield* failedSave(side);
  }
});

await Effect.runPromise(program.pipe(Effect.timeout("5 seconds")));
