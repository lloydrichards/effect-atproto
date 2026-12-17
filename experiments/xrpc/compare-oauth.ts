import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import {
  Array as Arr,
  Console,
  Deferred,
  Effect,
  Exit,
  Stream,
  String as Text,
} from "effect";
import { HttpClientError } from "effect/http";
import {
  AccessRejected,
  RefreshRejected,
  RouteMismatch,
} from "./fake-oauth.js";
import { createRecord, uploadBlob, xrpcPath } from "./fixtures.js";
import {
  appView,
  blobReply,
  bytes,
  collection,
  failure,
  fixture,
  labelPage,
  lostResponse,
  operations,
  pds,
  rejectToken,
  service,
  type Side,
} from "./oauth-fixtures.js";

const routingAndRefresh = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  const arrived = yield* Deferred.make<void>();
  let firstWave = 0;
  let accepted = "DPoP fake-access-1";
  const { session, pdsCalls, publicCalls, grants } = yield* fixture(
    Effect.fnUntraced(function* ({ request }) {
      if (request.headers["authorization"] === "DPoP fake-access-0") {
        firstWave++;
        if (firstWave === 2) yield* Deferred.succeed(arrived, undefined);
        yield* Deferred.await(arrived);
      }
      return request.headers["authorization"] === accepted
        ? Response.json(labelPage)
        : rejectToken(true);
    }),
  );

  deepStrictEqual(yield* session.public(appView, call.labels), labelPage);
  strictEqual(publicCalls.length, 1);
  const mismatch = failure(
    yield* Effect.exit(
      session.run("read", (http) => call.labels(http, appView)),
    ),
  );
  ok(mismatch instanceof RouteMismatch);
  strictEqual(publicCalls.length, 1);
  strictEqual(pdsCalls.length, 0);
  deepStrictEqual(
    yield* Effect.all(
      [
        session.run("read", call.labels, service),
        session.run("read", call.labels, service),
      ],
      { concurrency: 2 },
    ),
    [labelPage, labelPage],
  );
  deepStrictEqual(grants, ["fake-refresh-0"]);
  deepStrictEqual(
    Arr.map(pdsCalls, ({ request }) => request.headers["authorization"]),
    [
      "DPoP fake-access-0",
      "DPoP fake-access-0",
      "DPoP fake-access-1",
      "DPoP fake-access-1",
    ],
  );
  for (const hit of pdsCalls)
    strictEqual(hit.request.headers["atproto-proxy"], service);

  accepted = "DPoP fake-access-2";
  deepStrictEqual(yield* session.run("read", call.labels, service), labelPage);
  deepStrictEqual(grants, ["fake-refresh-0", "fake-refresh-1"]);
  strictEqual(pdsCalls.at(-1)?.request.headers["authorization"], accepted);
  yield* Console.log(
    `${side}: public and PDS routes isolated, two concurrent 401s share one refresh, rotated refresh token reused next round.`,
  );
});

const replayBodies = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  for (const scenario of [
    "json",
    "fresh-upload",
    "one-shot",
    "unconfirmed",
  ] as const) {
    let applied = 0;
    const { session, pdsCalls, grants } = yield* fixture((hit) =>
      Effect.sync(() => {
        if (hit.request.headers["authorization"] === "DPoP fake-access-0") {
          return rejectToken(scenario !== "unconfirmed");
        }
        applied++;
        return scenario === "json"
          ? new Response(null, { status: 200 })
          : Response.json(blobReply);
      }),
    );
    let opens = 0;
    const freshBody = () => {
      let opened = false;
      return Stream.unwrap(
        Effect.sync(() => {
          strictEqual(
            opened,
            false,
            "The upload source can only be opened once",
          );
          opened = true;
          opens++;
          return Stream.succeed(bytes);
        }),
      );
    };
    const oneShot = freshBody();
    if (scenario === "json") {
      yield* session.run("auth-rejection", call.update);
      for (const { body } of pdsCalls) {
        strictEqual(
          new TextDecoder().decode(body),
          '{"handle":"account.example.test"}',
        );
      }
    } else {
      const upload = call.upload(
        scenario === "one-shot" ? () => oneShot : freshBody,
      );
      const exit = yield* Effect.exit(
        session.run(
          scenario === "one-shot" ? "never" : "auth-rejection",
          upload,
        ),
      );
      if (scenario === "fresh-upload") {
        ok(Exit.isSuccess(exit));
        deepStrictEqual(exit.value, blobReply);
      } else {
        const error = failure(exit);
        ok(error instanceof AccessRejected);
        strictEqual(error.beforeHandler, scenario === "one-shot");
      }
      for (const { body, request } of pdsCalls) {
        strictEqual(request.url, `${pds}${xrpcPath(uploadBlob.nsid)}`);
        deepStrictEqual(body, bytes);
        strictEqual(request.headers["content-type"], "image/png");
      }
    }
    const replayed = scenario === "json" || scenario === "fresh-upload";
    strictEqual(pdsCalls.length, replayed ? 2 : 1);
    strictEqual(applied, replayed ? 1 : 0);
    deepStrictEqual(grants, replayed ? ["fake-refresh-0"] : []);
    if (scenario !== "json") strictEqual(opens, replayed ? 2 : 1);
  }
  yield* Console.log(
    `${side}: confirmed pre-handler rejection permits rebuilt JSON and fresh upload, one-shot and unconfirmed writes stop.`,
  );
});

const ambiguousOutcomes = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  let reads = 0;
  let applied = 0;
  const { session, pdsCalls, grants } = yield* fixture((hit) => {
    if (hit.request.method === "GET") {
      reads++;
      return reads === 1
        ? lostResponse(hit)
        : Effect.succeed(Response.json(labelPage));
    }
    strictEqual(hit.url.pathname, xrpcPath(createRecord.nsid));
    ok(Text.includes(new TextDecoder().decode(hit.body), collection));
    applied++;
    return lostResponse(hit);
  });
  deepStrictEqual(yield* session.run("read", call.labels), labelPage);
  const error = failure(
    yield* Effect.exit(session.run("auth-rejection", call.create)),
  );
  ok(HttpClientError.isHttpClientError(error));
  strictEqual(error.reason._tag, "TransportError");
  strictEqual(reads, 2);
  strictEqual(applied, 1);
  strictEqual(pdsCalls.length, 3);
  deepStrictEqual(grants, []);
  yield* Console.log(
    `${side}: a read retries a lost response once, createRecord stops even with reconstructible JSON.`,
  );
});

const refreshStops = Effect.fnUntraced(function* (side: Side) {
  const call = operations(side);
  for (const scenario of [
    "generic-401",
    "invalid-grant",
    "still-401",
  ] as const) {
    const { session, pdsCalls, grants } = yield* fixture(
      () =>
        Effect.succeed(
          scenario === "generic-401"
            ? new Response(null, { status: 401 })
            : rejectToken(true),
        ),
      { rejectRefresh: scenario === "invalid-grant" },
    );
    const error = failure(yield* Effect.exit(session.run("read", call.labels)));
    if (scenario === "invalid-grant") {
      ok(error instanceof RefreshRejected);
      strictEqual(error.status, 400);
    }
    if (scenario === "still-401") ok(error instanceof AccessRejected);
    strictEqual(pdsCalls.length, scenario === "still-401" ? 2 : 1);
    deepStrictEqual(
      grants,
      scenario === "generic-401" ? [] : ["fake-refresh-0"],
    );
  }
  yield* Console.log(
    `${side}: a generic 401, failed refresh, or rejected replacement token ends the attempt.`,
  );
});

const program = Effect.gen(function* () {
  for (const side of ["direct", "generated"] as const) {
    yield* routingAndRefresh(side);
    yield* replayBodies(side);
    yield* ambiguousOutcomes(side);
    yield* refreshStops(side);
  }
});

await Effect.runPromise(program.pipe(Effect.timeout("5 seconds")));
