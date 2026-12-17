import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { Cause, Console, Effect, Exit, Option } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import {
  checkResponse,
  directClient,
  generatedClient,
  UnexpectedResponse,
  XrpcRemoteError,
} from "./clients.js";
import {
  getRepo,
  json,
  origin,
  queryLabels,
  updateHandle,
  xrpcPath,
} from "./fixtures.js";

interface RequestCapture {
  method: string;
  url: URL;
  contentType: string | undefined;
  body: string | undefined;
}

const observe = Effect.fnUntraced(function* <A, E>(
  respond: () => Response,
  call: (client: HttpClient.HttpClient) => Effect.Effect<A, E>,
) {
  const requests: Array<RequestCapture> = [];
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      requests.push({
        method: request.method,
        url,
        contentType: request.headers["content-type"],
        body:
          request.body._tag === "Uint8Array"
            ? new TextDecoder().decode(request.body.body)
            : undefined,
      });
      return HttpClientResponse.fromWeb(request, respond());
    }),
  );
  const exit = yield* Effect.exit(call(client));
  return { exit, requests };
});

function singleRequest(
  requests: ReadonlyArray<RequestCapture>,
  method: string,
  nsid: string,
) {
  strictEqual(requests.length, 1);
  const request = requests[0];
  ok(request);
  strictEqual(request.method, method);
  strictEqual(request.url.origin, origin);
  strictEqual(request.url.pathname, xrpcPath(nsid));
  return request;
}

function success<A>(exit: Exit.Exit<A, unknown>) {
  if (Exit.isFailure(exit)) {
    throw Cause.squash(exit.cause);
  }
  return exit.value;
}

function failure<A, E>(exit: Exit.Exit<A, E>) {
  ok(Exit.isFailure(exit));
  return Option.getOrThrow(Cause.findErrorOption(exit.cause));
}

const program = Effect.gen(function* () {
  const did = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
  const query = {
    uriPatterns: [`at://${did}/*`, `at://${did}/app.bsky.feed.post/test`],
    sources: ["did:web:labels.example.test"],
    cursor: "next token+?",
  };
  const labelPage = { cursor: "next", labels: [] };
  const labelResponse = () =>
    Response.json({ ...labelPage, extension: "new field" });
  for (const limit of [undefined, queryLabels.defaultLimit, 9]) {
    const input = limit === undefined ? query : { ...query, limit };
    const direct = yield* observe(labelResponse, (http) =>
      directClient(http).queryLabels(input),
    );
    const generated = yield* observe(labelResponse, (http) =>
      generatedClient(http).pipe(
        Effect.flatMap((client) => client.queryLabels({ query: input })),
      ),
    );
    const directRequest = singleRequest(
      direct.requests,
      "GET",
      queryLabels.nsid,
    );
    const generatedRequest = singleRequest(
      generated.requests,
      "GET",
      queryLabels.nsid,
    );
    for (const { url } of [directRequest, generatedRequest]) {
      deepStrictEqual(
        url.searchParams.getAll("uriPatterns"),
        query.uriPatterns,
      );
      deepStrictEqual(url.searchParams.getAll("sources"), query.sources);
      strictEqual(url.searchParams.get("cursor"), query.cursor);
    }
    strictEqual(
      directRequest.url.searchParams.get("limit"),
      String(limit ?? queryLabels.defaultLimit),
    );
    strictEqual(
      generatedRequest.url.searchParams.get("limit"),
      limit === undefined ? null : String(limit),
    );
    deepStrictEqual(success(direct.exit), labelPage);
    deepStrictEqual(success(generated.exit), labelPage);
  }
  yield* Console.log(
    "queryLabels: repeated keys, escaping, explicit and omitted defaults, extra fields",
  );

  const invalidQuery = { ...query, limit: 251 };
  const directInvalid = yield* observe(labelResponse, (http) =>
    directClient(http).queryLabels(invalidQuery),
  );
  const generatedInvalid = yield* observe(labelResponse, (http) =>
    generatedClient(http).pipe(
      Effect.flatMap((client) => client.queryLabels({ query: invalidQuery })),
    ),
  );
  for (const observed of [directInvalid, generatedInvalid]) {
    strictEqual(failure(observed.exit)._tag, "SchemaError");
    deepStrictEqual(observed.requests, []);
  }
  yield* Console.log(
    "queryLabels: both reject an out-of-range limit before transport",
  );

  const payload = { handle: "example.test" };
  const empty = () => new Response(null, { status: 200 });
  const directPost = yield* observe(empty, (http) =>
    directClient(http).updateHandle(payload),
  );
  const generatedPost = yield* observe(empty, (http) =>
    generatedClient(http).pipe(
      Effect.flatMap((client) => client.updateHandle({ payload })),
    ),
  );
  for (const observed of [directPost, generatedPost]) {
    const req = singleRequest(observed.requests, "POST", updateHandle.nsid);
    strictEqual(req.contentType, json);
    strictEqual(req.body, '{"handle":"example.test"}');
    strictEqual(success(observed.exit), undefined);
  }
  yield* Console.log("updateHandle: matching JSON body and empty HTTP 200");

  const repoQuery = { did };
  const bytes = new Uint8Array([0, 255, 128, 13, 10]);
  for (const mediaType of [getRepo.mediaType, "text/plain"]) {
    const respond = () =>
      new Response(bytes, { headers: { "content-type": mediaType } });
    const direct = yield* observe(respond, (http) =>
      directClient(http).getRepo(repoQuery),
    );
    const generated = yield* observe(respond, (http) =>
      generatedClient(http).pipe(
        Effect.flatMap((client) => client.getRepo({ query: repoQuery })),
      ),
    );
    for (const { requests } of [direct, generated]) {
      const { url } = singleRequest(requests, "GET", getRepo.nsid);
      strictEqual(url.searchParams.get("did"), did);
    }
    if (mediaType === getRepo.mediaType) {
      deepStrictEqual(success(direct.exit), bytes);
    } else {
      const error = failure(direct.exit);
      ok(error instanceof UnexpectedResponse);
      strictEqual(error.reason, "media-type");
    }
    deepStrictEqual(success(generated.exit), bytes);
  }
  yield* Console.log(
    "getRepo: matching bytes, divergent handling of a wrong Content-Type",
  );

  for (const error of ["RepoNotFound", "RepoTakendown"]) {
    const envelope = { error, message: "fixture detail" };
    const respond = () =>
      Response.json(envelope, { status: 400, headers: { "retry-after": "5" } });
    const direct = yield* observe(respond, (http) =>
      directClient(http).getRepo(repoQuery),
    );
    const generated = yield* observe(respond, (http) =>
      generatedClient(http).pipe(
        Effect.flatMap((client) =>
          client.getRepo({
            query: repoQuery,
            responseMode: "decoded-and-response",
          }),
        ),
      ),
    );
    const remote = failure(direct.exit);
    ok(remote instanceof XrpcRemoteError);
    strictEqual(remote.error, error);
    strictEqual(remote.detail, envelope.message);
    strictEqual(remote.status, 400);
    strictEqual(remote.retryAfter, "5");
    deepStrictEqual(failure(generated.exit), envelope);
  }
  yield* Console.log("getRepo: two known names on HTTP 400, metadata differs");

  for (const { status, respond } of [
    {
      status: 400,
      respond: () => Response.json({ error: "FutureName" }, { status: 400 }),
    },
    {
      status: 429,
      respond: () =>
        Response.json(
          { error: "Throttled" },
          { status: 429, headers: { "retry-after": "5" } },
        ),
    },
    {
      status: 502,
      respond: () =>
        new Response("proxy unavailable", {
          status: 502,
          headers: { "content-type": "text/plain" },
        }),
    },
  ]) {
    const direct = yield* observe(respond, (http) =>
      directClient(http).getRepo(repoQuery),
    );
    const generated = yield* observe(respond, (http) =>
      generatedClient(http).pipe(
        Effect.flatMap((client) => client.getRepo({ query: repoQuery })),
      ),
    );
    const raw = yield* observe(respond, (http) =>
      generatedClient(http).pipe(
        Effect.flatMap((client) =>
          client.getRepo({ query: repoQuery, responseMode: "response-only" }),
        ),
        Effect.flatMap((response) =>
          checkResponse(response, getRepo.mediaType),
        ),
      ),
    );

    const directError = failure(direct.exit);
    ok(
      directError instanceof XrpcRemoteError ||
        directError instanceof UnexpectedResponse,
    );
    strictEqual(directError.status, status);
    if (status === 502) {
      ok(directError instanceof UnexpectedResponse);
      strictEqual(directError.reason, "error-envelope");
    } else {
      ok(directError instanceof XrpcRemoteError);
      strictEqual(
        directError.error,
        status === 400 ? "FutureName" : "Throttled",
      );
      strictEqual(directError.retryAfter, status === 429 ? "5" : undefined);
    }
    deepStrictEqual(failure(raw.exit), directError);

    const generatedError = failure(generated.exit);
    ok(HttpClientError.isHttpClientError(generatedError));
    strictEqual(
      generatedError.reason._tag,
      status === 400 ? "StatusCodeError" : "DecodeError",
    );
    const response = generatedError.response;
    ok(response);
    strictEqual(response.status, status);
    strictEqual(
      response.headers["retry-after"],
      status === 429 ? "5" : undefined,
    );
    if (status === 400) {
      ok(Exit.isFailure(generated.exit));
      strictEqual(generated.exit.cause.reasons.length, 2);
    }
  }
  yield* Console.log(
    "getRepo: unknown 400 name, 429 JSON, and 502 plain-text fallback",
  );
});

await Effect.runPromise(program);
