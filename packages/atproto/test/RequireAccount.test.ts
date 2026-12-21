import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Result,
  Schema,
  SchemaGetter,
  Stream,
} from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { expect, expectTypeOf, it, vi } from "vitest";
import {
  AccountChallenge,
  AccountVerifier,
  AccountVerifierUnavailable,
  CurrentAccount,
  RequireAccount,
  Xrpc,
  XrpcBody,
  XrpcGroup,
  XrpcServer,
  type AccountRequest,
} from "../src/index.js";

const write = Xrpc.procedure("com.example.notes.write", {
  input: XrpcBody.json(Schema.Struct({ text: Schema.String })),
  output: XrpcBody.json(
    Schema.Struct({ before: Schema.String, after: Schema.String }),
  ),
  errors: ["NoteAlreadyExists"],
});

const read = Xrpc.query("com.example.notes.status", {
  output: XrpcBody.json(Schema.Struct({ ready: Schema.Boolean })),
});

const Notes = XrpcGroup.make("protected-notes", read, write).middleware(
  write,
  RequireAccount,
);

const PublicNotes = XrpcGroup.make("public-notes", read);

const readJson = (response: Response) => Effect.promise(() => response.json());

const origin = "https://notes.test";
const writePath = "/xrpc/com.example.notes.write";
const readPath = "/xrpc/com.example.notes.status";
const errorStatus = { NoteAlreadyExists: 409 };

const success = (did: string) => ({
  account: { did, scopes: ["atproto"] },
  nonce: did,
});

function verify(request: AccountRequest) {
  const token = request.headers["authorization"];

  if (token === undefined) {
    return Effect.fail(
      new AccountChallenge({
        reason: "MissingCredentials",
        nonce: "test-nonce",
      }),
    );
  }

  if (token !== "DPoP alice" && token !== "DPoP bob") {
    return Effect.fail(
      new AccountChallenge({ reason: "InvalidToken", nonce: "test-nonce" }),
    );
  }

  if (request.headers["dpop"] !== "fixture-proof") {
    return Effect.fail(
      new AccountChallenge({ reason: "NonceRequired", nonce: "test-nonce" }),
    );
  }

  return Effect.succeed(
    success(token === "DPoP alice" ? "did:plc:alice" : "did:plc:bob"),
  );
}

type WriteHandler = (request: {
  readonly input: { readonly text: string };
}) => Effect.Effect<
  { readonly before: string; readonly after: string },
  XrpcServer.DeclaredError<"NoteAlreadyExists">,
  CurrentAccount
>;

const readStatus = () => Effect.succeed({ ready: true });

const resolveAccount: WriteHandler = Effect.fnUntraced(function* ({ input }) {
  const account = yield* CurrentAccount;

  if (input.text === "duplicate")
    return yield* Effect.fail(XrpcServer.error("NoteAlreadyExists"));

  return { before: account.did, after: account.did };
});

function routes(
  run: WriteHandler,
  verifyRequest: AccountVerifier["Service"]["verify"],
) {
  const handlers = XrpcServer.handlers(Notes, (builder) =>
    builder.handle(read, readStatus).handle(write, run, { errorStatus }),
  );

  const auth = RequireAccount.layer.pipe(
    Layer.provide(Layer.succeed(AccountVerifier, { verify: verifyRequest })),
  );

  return XrpcServer.layer(Notes).pipe(
    Layer.provide([handlers, auth]),
    Layer.provide(HttpServer.layerServices),
  );
}

function withServer<A, E, R>(
  test: (
    send: (request: Request) => Effect.Effect<Response>,
  ) => Effect.Effect<A, E, R>,
  run = resolveAccount,
  verifyRequest: AccountVerifier["Service"]["verify"] = verify,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(routes(run, verifyRequest))),
        (app) => Effect.promise(() => app.dispose()),
      );

      return yield* test((request) =>
        Effect.promise(() => app.handler(request)),
      );
    }),
  );
}

function post(token: string, body: string, proof = "fixture-proof") {
  return new Request(origin + writePath, {
    method: "POST",
    headers: {
      authorization: token,
      dpop: proof,
      "content-type": "application/json",
    },
    body,
  });
}

it("checks CurrentAccount per endpoint and requires the verifier layer only for protected routes", () => {
  expectTypeOf<
    Extract<
      Layer.Services<ReturnType<typeof XrpcServer.layer<typeof Notes>>>,
      RequireAccount
    >
  >().toEqualTypeOf<RequireAccount>();
  expectTypeOf<
    Extract<
      Layer.Services<ReturnType<typeof XrpcServer.layer<typeof PublicNotes>>>,
      RequireAccount
    >
  >().toEqualTypeOf<never>();

  const handlers = XrpcServer.handlers(Notes, (builder) =>
    builder
      .handle(read, readStatus)
      .handle(write, resolveAccount, { errorStatus }),
  );

  expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<never>();

  const invalid = () =>
    XrpcServer.handlers<typeof Notes, never>(Notes, (builder) =>
      // @ts-expect-error Protection on write cannot satisfy CurrentAccount on read.
      builder
        .handle(read, () => Effect.as(CurrentAccount, { ready: true }))
        .handle(write, resolveAccount, { errorStatus }),
    );

  expectTypeOf(invalid).toBeFunction();

  const other = Xrpc.query("com.example.notes.other", { output: read.output });

  const choose = (endpoint: typeof read | typeof other) => {
    const group = XrpcGroup.make("dynamic", read, other);

    // @ts-expect-error One runtime choice cannot protect both routes.
    group.middleware(endpoint, RequireAccount);

    return XrpcServer.handlers(group, (builder) =>
      // @ts-expect-error A single binding cannot implement both routes.
      builder.handle(endpoint, readStatus),
    );
  };

  expectTypeOf(choose).toBeFunction();
});

it("rejects cached public bindings when a group requires authentication", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const secured = PublicNotes.middleware(read, RequireAccount);

        type Build = Parameters<
          typeof XrpcServer.handlers<typeof PublicNotes, never>
        >[1];

        let cached: ReturnType<Build> | undefined;

        const build: Build = (builder) =>
          (cached ??= builder.handle(read, readStatus));

        yield* Layer.build(XrpcServer.handlers(PublicNotes, build));

        const exit = yield* Effect.exit(
          Layer.build(XrpcServer.handlers(secured, build)),
        );

        expect(
          Exit.isFailure(exit) &&
            Result.getOrUndefined(Cause.findDefect(exit.cause)),
        ).toEqual(new TypeError(`Invalid account protection for ${read.nsid}`));
      }),
    ),
  ));

it("requires a concrete group protection policy when registering handlers", () => {
  const group = XrpcGroup.make("both", read, write);
  const readOnly = group.middleware(read, RequireAccount);
  const writeOnly = group.middleware(write, RequireAccount);
  const both = readOnly.middleware(write, RequireAccount);
  const status = () => Effect.as(CurrentAccount, { ready: true });

  const handlers = XrpcServer.handlers(both, (builder) =>
    builder.handle(read, status).handle(write, resolveAccount, { errorStatus }),
  );

  expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<never>();

  const invalid = (flag: boolean) => {
    const selected = flag ? readOnly : writeOnly;
    const optional = flag ? writeOnly : group;

    // @ts-expect-error Choosing a policy at runtime does not protect both endpoints.
    XrpcServer.handlers<typeof selected, never>(selected, (builder) =>
      builder
        .handle(read, status)
        .handle(write, resolveAccount, { errorStatus }),
    );

    // @ts-expect-error A protected group must remain distinct from its public base.
    XrpcServer.handlers<typeof optional, never>(optional, (builder) =>
      builder
        .handle(read, readStatus)
        .handle(write, resolveAccount, { errorStatus }),
    );

    const publicGroup: XrpcGroup.Group<"both", typeof group.endpoints> = group;

    return XrpcServer.handlers<typeof publicGroup, never>(
      publicGroup,
      (builder) =>
        // @ts-expect-error A group annotation cannot grant account access.
        builder
          .handle(read, readStatus)
          .handle(write, resolveAccount, { errorStatus }),
    );
  };

  expectTypeOf(invalid).toBeFunction();
});

it("requires account middleware for response encoders and streamed bodies", () => {
  const owner = Schema.String.pipe(
    Schema.decode({
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.transformEffect((value) =>
        Effect.as(CurrentAccount, value),
      ),
    }),
  );

  const json = Xrpc.query("com.example.notes.owner", {
    output: XrpcBody.json(owner),
  });

  const bytes = Xrpc.query("com.example.notes.export", {
    output: XrpcBody.bytes("text/plain"),
  });

  const owners = XrpcGroup.make("owner", json);
  const exports = XrpcGroup.make("export", bytes);

  const invalid = () => {
    XrpcServer.handlers<typeof owners, never>(owners, (builder) =>
      // @ts-expect-error Only the output encoder requires CurrentAccount.
      builder.handle(json, () => Effect.succeed("notes")),
    );

    return XrpcServer.handlers<typeof exports, never>(exports, (builder) =>
      // @ts-expect-error Only the stream source requires CurrentAccount.
      builder.handle(bytes, () =>
        Effect.succeed({
          body: Stream.fromEffect(
            Effect.map(CurrentAccount, ({ did }) =>
              new TextEncoder().encode(did),
            ),
          ),
        }),
      ),
    );
  };

  expectTypeOf(invalid).toBeFunction();
});

it("returns a nonce challenge before reading the body or entering the handler", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = post("DPoP alice", "malformed JSON", "stale");
      const handler = vi.fn(resolveAccount);
      const verifier = vi.fn(verify);
      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const response = yield* send(request);
            expect(response.status).toBe(401);
            expect(response.headers.get("www-authenticate")).toBe(
              'DPoP error="use_dpop_nonce"',
            );
            expect(response.headers.get("dpop-nonce")).toBe("test-nonce");
            expect(response.headers.get("cache-control")).toBe("no-store");
            expect(yield* readJson(response)).toEqual({
              error: "use_dpop_nonce",
            });
            expect(request.bodyUsed).toBe(false);
            expect(handler).not.toHaveBeenCalled();
            expect(verifier).toHaveBeenCalledWith({
              method: "POST",
              target: writePath,
              headers: expect.objectContaining({
                authorization: "DPoP alice",
                dpop: "stale",
              }),
            });
          }),
        handler,
        verifier,
      );
    }),
  ));

it.each([
  [undefined, "AuthenticationRequired", "DPoP"],
  ["DPoP unknown", "invalid_token", 'DPoP error="invalid_token"'],
] as const)(
  "challenges credentials %s before reading the body",
  (authorization, error, challenge) =>
    Effect.runPromise(
      withServer((send) =>
        Effect.gen(function* () {
          const headers = new Headers({ "content-type": "application/json" });

          if (authorization !== undefined)
            headers.set("authorization", authorization);

          const request = new Request(origin + writePath, {
            method: "POST",
            headers,
            body: "malformed JSON",
          });

          const response = yield* send(request);
          expect(response.status).toBe(401);
          expect(response.headers.get("www-authenticate")).toBe(challenge);
          expect(response.headers.get("dpop-nonce")).toBe("test-nonce");
          expect(request.bodyUsed).toBe(false);
          expect(yield* readJson(response)).toEqual({ error });
        }),
      ),
    ),
);

it("keeps overlapping requests' accounts and response nonces independent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const aliceEntered = yield* Deferred.make<void>();
      const releaseAlice = yield* Deferred.make<void>();

      const run = Effect.fnUntraced(function* () {
        const before = yield* CurrentAccount;

        if (before.did === "did:plc:alice") {
          yield* Deferred.succeed(aliceEntered, undefined);
          yield* Deferred.await(releaseAlice);
        }

        const after = yield* CurrentAccount;

        return { before: before.did, after: after.did };
      });

      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const alice = yield* Effect.forkChild(
              send(post("DPoP alice", '{"text":"hello"}')),
            );

            yield* Deferred.await(aliceEntered).pipe(
              Effect.timeout("2 seconds"),
            );
            const bob = yield* send(post("DPoP bob", '{"text":"hello"}'));
            yield* Deferred.succeed(releaseAlice, undefined);
            const a = yield* Fiber.join(alice);

            expect(a.status).toBe(200);
            expect(a.headers.get("dpop-nonce")).toBe("did:plc:alice");
            expect(yield* readJson(a)).toEqual({
              before: "did:plc:alice",
              after: "did:plc:alice",
            });
            expect(bob.status).toBe(200);
            expect(bob.headers.get("dpop-nonce")).toBe("did:plc:bob");
            expect(yield* readJson(bob)).toEqual({
              before: "did:plc:bob",
              after: "did:plc:bob",
            });
          }),
        run,
      );
    }),
  ));

it("preserves the nonce on declared and decoding errors and leaves public endpoints independent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const verifier = vi.fn(verify);
      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const publicResponse = yield* send(new Request(origin + readPath));
            expect(publicResponse.status).toBe(200);
            expect(publicResponse.headers.has("dpop-nonce")).toBe(false);
            expect(verifier).not.toHaveBeenCalled();

            const declared = yield* send(
              post("DPoP alice", '{"text":"duplicate"}'),
            );

            expect(declared.status).toBe(409);
            expect(declared.headers.get("dpop-nonce")).toBe("did:plc:alice");
            expect(declared.headers.has("www-authenticate")).toBe(false);
            expect(declared.headers.get("cache-control")).toBe("no-store");
            expect(yield* readJson(declared)).toEqual({
              error: "NoteAlreadyExists",
            });

            const invalid = yield* send(post("DPoP alice", "{}"));
            expect(invalid.status).toBe(400);
            expect(invalid.headers.get("dpop-nonce")).toBe("did:plc:alice");
            expect(yield* readJson(invalid)).toEqual({
              error: "InvalidRequest",
            });
          }),
        resolveAccount,
        verifier,
      );
    }),
  ));

it("fails closed when the verifier is unavailable and preserves a known nonce", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const handler = vi.fn(resolveAccount);
      yield* withServer(
        (send) =>
          Effect.gen(function* () {
            const request = post("DPoP alice", '{"text":"hello"}');
            const response = yield* send(request);
            expect(response.status).toBe(500);
            expect(response.headers.get("dpop-nonce")).toBe("test-nonce");
            expect(response.headers.has("www-authenticate")).toBe(false);
            expect(request.bodyUsed).toBe(false);
            expect(handler).not.toHaveBeenCalled();
            expect(yield* readJson(response)).toEqual({
              error: "InternalServerError",
            });
          }),
        handler,
        () =>
          Effect.fail(new AccountVerifierUnavailable({ nonce: "test-nonce" })),
      );
    }),
  ));
