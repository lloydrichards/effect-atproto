import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import {
  Cause,
  Console,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  type Scope,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";
import {
  directClient,
  generatedClient,
  UnexpectedResponse,
  XrpcRemoteError,
} from "./clients.js";
import { getBlob, getRepo, origin, uploadBlob, xrpcPath } from "./fixtures.js";

const chunks = [
  new Uint8Array([0, 255, 128]),
  new Uint8Array([13, 10]),
] as const;
const size = chunks[0].length + chunks[1].length;
const did = "did:web:repo.example.test";
const cid = "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
const blobQuery = { did, cid };
const mediaTypes = ["image/png", "text/plain; charset=utf-8"];

type FetchFixture = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Effect.Effect<Response, never, Scope.Scope>;

function withFetch<A, E, R>(
  respond: FetchFixture,
  effect: Effect.Effect<A, E, R>,
) {
  return effect.pipe(
    Effect.provideService(
      FetchHttpClient.Fetch,
      Object.assign(
        (input: RequestInfo | URL, init?: RequestInit) =>
          Effect.runPromise(Effect.scoped(respond(input, init))),
        { preconnect: () => {} },
      ),
    ),
  );
}

function checkRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  method: string,
  nsid: string,
) {
  ok(input instanceof URL);
  strictEqual(input.origin, origin);
  strictEqual(input.pathname, xrpcPath(nsid));
  strictEqual(init?.method, method);
  ok(init.signal);
  return {
    url: input,
    headers: new Headers(init.headers),
    signal: init.signal,
    body: init.body,
  };
}

function uploadReader(body: RequestInit["body"]) {
  ok(body instanceof ReadableStream);
  return Effect.acquireRelease(
    Effect.sync(() => body.getReader()),
    (reader) => Effect.sync(() => reader.releaseLock()),
  );
}

function blobResponse(contentType: string) {
  const mimeType = contentType === "image/png" ? "image/png" : "text/plain";
  return { blob: { $type: "blob", ref: { $link: cid }, mimeType, size } };
}

function uploadFixture(expectedContentType: string): FetchFixture {
  return Effect.fnUntraced(function* (input, init) {
    const { headers, body } = checkRequest(
      input,
      init,
      "POST",
      uploadBlob.nsid,
    );
    strictEqual(headers.get("content-type"), expectedContentType);
    strictEqual(headers.get("content-length"), null);
    const reader = yield* uploadReader(body);
    for (const chunk of chunks) {
      deepStrictEqual(yield* Effect.promise(() => reader.read()), {
        value: chunk,
        done: false,
      });
    }
    strictEqual((yield* Effect.promise(() => reader.read())).done, true);
    return Response.json(blobResponse(expectedContentType));
  });
}

function downloadFixture(nsid: string, contentType: string): FetchFixture {
  return (input, init) =>
    Effect.sync(() => {
      const { url } = checkRequest(input, init, "GET", nsid);
      strictEqual(url.searchParams.get("did"), did);
      if (nsid === getBlob.nsid) strictEqual(url.searchParams.get("cid"), cid);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      });
      return new Response(body, {
        headers: {
          "content-type": contentType,
          "content-length": String(size),
        },
      });
    });
}

const cancelUpload = Effect.fnUntraced(function* <A, E>(
  send: (body: Stream.Stream<Uint8Array>) => Effect.Effect<A, E>,
) {
  const firstRead = yield* Deferred.make<AbortSignal>();
  const finalized = yield* Deferred.make<void>();
  const fetchFinished = yield* Deferred.make<void>();
  const body = Stream.succeed(chunks[0]).pipe(
    Stream.concat(Stream.fromEffect(Effect.never)),
    Stream.ensuring(Deferred.succeed(finalized, undefined)),
  );
  const fetch: FetchFixture = Effect.fnUntraced(
    function* (input, init) {
      const request = checkRequest(input, init, "POST", uploadBlob.nsid);
      const reader = yield* uploadReader(request.body);
      deepStrictEqual(yield* Effect.promise(() => reader.read()), {
        value: chunks[0],
        done: false,
      });
      yield* Deferred.succeed(firstRead, request.signal);
      // No response headers until the request body has finished.
      yield* Effect.promise(() => reader.read());
      return Response.json(blobResponse("image/png"));
    },
    Effect.scoped,
    Effect.ensuring(Deferred.succeed(fetchFinished, undefined)),
  );
  const fiber = yield* withFetch(fetch, send(body)).pipe(Effect.forkChild);
  const signal = yield* Deferred.await(firstRead);
  strictEqual(signal.aborted, false);
  yield* Fiber.interrupt(fiber);
  const exit = yield* Fiber.await(fiber);
  ok(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause));
  yield* Deferred.await(finalized);
  yield* Deferred.await(fetchFinished);
  strictEqual(signal.aborted, true);
});

const earlyUploadRejection = Effect.fnUntraced(function* <E>(
  send: (
    body: Stream.Stream<Uint8Array>,
  ) => Effect.Effect<unknown, E, Scope.Scope>,
) {
  const received = yield* Deferred.make<AbortSignal>();
  const finalized = yield* Deferred.make<void>();
  const source = Stream.succeed(chunks[0]).pipe(
    Stream.concat(Stream.fromEffect(Effect.never)),
    Stream.ensuring(Deferred.succeed(finalized, undefined)),
  );
  const fetch: FetchFixture = Effect.fnUntraced(function* (input, init) {
    const request = checkRequest(input, init, "POST", uploadBlob.nsid);
    const reader = yield* uploadReader(request.body);
    deepStrictEqual(yield* Effect.promise(() => reader.read()), {
      value: chunks[0],
      done: false,
    });
    yield* Deferred.succeed(received, request.signal);
    // The server rejects the upload while more data could still arrive.
    return Response.json({ error: "PayloadTooLarge" }, { status: 413 });
  });

  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const exit = yield* Effect.exit(withFetch(fetch, send(source)));
      ok(Exit.isFailure(exit));
      const error = Option.getOrThrow(Cause.findErrorOption(exit.cause));
      const signal = yield* Deferred.await(received);
      return { error, signal, abortedOnError: signal.aborted };
    }),
  );
  yield* Deferred.await(finalized);
  strictEqual(result.signal.aborted, true);
  return result;
});

const downloadCancellation = Effect.fnUntraced(function* <E, E2>(
  open: Effect.Effect<Stream.Stream<Uint8Array, E2>, E>,
  mode: "take-one" | "interrupt",
) {
  const opened = yield* Deferred.make<AbortSignal>();
  const secondPull = yield* Deferred.make<void>();
  const cancelled = yield* Deferred.make<void>();
  const fetch: FetchFixture = (input, init) =>
    Effect.sync(() => {
      const { signal } = checkRequest(input, init, "GET", getBlob.nsid);
      Deferred.doneUnsafe(opened, Effect.succeed(signal));
      let sentFirst = false;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (sentFirst) {
              Deferred.doneUnsafe(secondPull, Effect.void);
            } else {
              sentFirst = true;
              controller.enqueue(chunks[0]);
            }
          },
          cancel() {
            Deferred.doneUnsafe(cancelled, Effect.void);
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(body, { headers: { "content-type": "image/png" } });
    });

  const body = yield* withFetch(fetch, open);
  const signal = yield* Deferred.await(opened);
  strictEqual(signal.aborted, false);
  if (mode === "take-one") {
    deepStrictEqual(Option.getOrThrow(yield* Stream.runHead(body)), chunks[0]);
  } else {
    const fiber = yield* Stream.runDrain(body).pipe(Effect.forkChild);
    yield* Deferred.await(secondPull);
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    ok(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause));
  }
  yield* Deferred.await(cancelled);
  strictEqual(signal.aborted, true);
});

const abandonDownload = Effect.fnUntraced(function* <E>(
  open: Effect.Effect<unknown, E, Scope.Scope>,
) {
  const opened = yield* Deferred.make<AbortSignal>();
  let pulls = 0;
  const fetch: FetchFixture = Effect.fnUntraced(function* (input, init) {
    const { signal } = checkRequest(input, init, "GET", getBlob.nsid);
    yield* Deferred.succeed(opened, signal);
    return new Response(
      new ReadableStream(
        {
          pull() {
            pulls++;
          },
        },
        { highWaterMark: 0 },
      ),
      { headers: { "content-type": "image/png" } },
    );
  });
  const signal = yield* Effect.scoped(
    Effect.gen(function* () {
      yield* withFetch(fetch, open);
      const signal = yield* Deferred.await(opened);
      strictEqual(signal.aborted, false);
      return signal;
    }),
  );
  strictEqual(pulls, 0);
  strictEqual(signal.aborted, true);
});

const program = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const direct = directClient(http);
  const generated = yield* generatedClient(http);
  const scoped = HttpClient.withScope(http);
  const scopedDirect = directClient(scoped);
  const scopedGenerated = yield* generatedClient(scoped);

  for (const contentType of mediaTypes) {
    const fetch = uploadFixture(contentType);
    deepStrictEqual(
      yield* withFetch(
        fetch,
        direct.uploadBlob(Stream.make(...chunks), contentType, size),
      ),
      blobResponse(contentType),
    );
    deepStrictEqual(
      yield* withFetch(
        fetch,
        generated.uploadBlob({
          headers: {
            "content-type": contentType,
            "content-length": String(size),
          },
          payload: Stream.make(...chunks),
        }),
      ),
      blobResponse(contentType),
    );
  }
  yield* withFetch(
    uploadFixture(uploadBlob.mediaType),
    generated.uploadBlob({
      headers: {},
      payload: Stream.make(...chunks),
    }),
  );
  yield* Console.log(
    "uploadBlob: both send concrete overrides and streamed chunks. The generated default sends */*.",
  );

  for (const contentType of mediaTypes) {
    const fetch = downloadFixture(getBlob.nsid, contentType);
    const left = yield* withFetch(fetch, direct.getBlob(blobQuery));
    const right = yield* withFetch(
      fetch,
      generated.getBlob({ query: blobQuery }),
    );
    strictEqual(left.contentType, contentType);
    strictEqual(right.headers["content-type"], contentType);
    strictEqual(left.contentLength, String(size));
    strictEqual(right.headers["content-length"], String(size));
    deepStrictEqual(yield* Stream.runCollect(left.body), chunks);
    deepStrictEqual(yield* Stream.runCollect(right.body), chunks);
  }

  const repoQuery = { did };
  const car = downloadFixture(getRepo.nsid, getRepo.mediaType);
  const wrongMime = downloadFixture(getRepo.nsid, "text/plain");
  const directCar = yield* withFetch(car, direct.getRepoStream(repoQuery));
  const generatedCar = yield* withFetch(
    car,
    generated.getRepoStream({ query: repoQuery }),
  );
  deepStrictEqual(yield* Stream.runCollect(directCar), chunks);
  deepStrictEqual(yield* Stream.runCollect(generatedCar), chunks);
  const wrong = yield* Effect.flip(
    Effect.scoped(withFetch(wrongMime, scopedDirect.getRepoStream(repoQuery))),
  );
  ok(wrong instanceof UnexpectedResponse);
  strictEqual(wrong.reason, "media-type");
  const lenient = yield* withFetch(
    wrongMime,
    generated.getRepoStream({ query: repoQuery }),
  );
  deepStrictEqual(yield* Stream.runCollect(lenient), chunks);
  yield* Console.log(
    "getBlob/getRepo: wildcard headers and chunks preserved. The single generated CAR decoder accepts text/plain.",
  );

  yield* cancelUpload((body) => direct.uploadBlob(body, "image/png"));
  yield* cancelUpload((payload) =>
    generated.uploadBlob({ headers: { "content-type": "image/png" }, payload }),
  );
  yield* Console.log(
    "uploadBlob: interrupting before response headers aborts Fetch and finalizes both request sources.",
  );

  const directRejection = yield* earlyUploadRejection((body) =>
    scopedDirect.uploadBlob(body, "image/png"),
  );
  ok(directRejection.error instanceof XrpcRemoteError);
  strictEqual(directRejection.error.status, 413);
  strictEqual(directRejection.abortedOnError, true);
  const generatedRejection = yield* earlyUploadRejection((payload) =>
    scopedGenerated.uploadBlob({
      headers: { "content-type": "image/png" },
      payload,
    }),
  );
  ok(HttpClientError.isHttpClientError(generatedRejection.error));
  strictEqual(generatedRejection.error.response?.status, 413);
  strictEqual(generatedRejection.abortedOnError, false);
  yield* Console.log(
    "uploadBlob: direct decoding stops the upload on an early 413. The undeclared generated error needs scope closure.",
  );

  const directBody = direct
    .getBlob(blobQuery)
    .pipe(Effect.map(({ body }) => body));
  const generatedBody = generated
    .getBlob({ query: blobQuery })
    .pipe(Effect.map(({ body }) => body));
  for (const mode of ["take-one", "interrupt"] as const) {
    yield* downloadCancellation(directBody, mode);
    yield* downloadCancellation(generatedBody, mode);
  }
  yield* Console.log(
    "getBlob: stopping after one chunk or interrupting a pending read cancels the Web body and aborts Fetch on both paths.",
  );
  yield* abandonDownload(scopedDirect.getBlob(blobQuery));
  yield* abandonDownload(scopedGenerated.getBlob({ query: blobQuery }));
  yield* Console.log(
    "getBlob: closing HttpClient.withScope aborts even when nobody reads the body.",
  );
});

await program.pipe(
  Effect.timeout("5 seconds"),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
