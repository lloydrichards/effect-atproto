// https://atproto.com/specs/xrpc — byte bodies. Resource lifetime follows the SDK scope contract.
import {
  type Fetch,
  type WebFixtureError,
  web,
  respond,
  withXrpcClient,
} from "./support/http.js";
import {
  Array as Arr,
  Cause,
  Context,
  Latch,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Predicate,
  References,
  Result,
  Schema,
  type Scope,
  Stream,
} from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
} from "effect/http";
import { assert, expect, expectTypeOf, it, vi } from "vitest";
import { XrpcServer, Xrpc, XrpcClient } from "../src/index.js";

const origin = "https://blobs.test";
const uploadPath = "/xrpc/com.example.blobs.upload";
const fixedPath = "/xrpc/com.example.blobs.replace";
const downloadPath = "/xrpc/com.example.blobs.download";
const png = 'Image/PNG; label="test; value"';
const data = new Uint8Array([1, 2, 3]);

const uploadResult = Xrpc.json(
  Schema.Struct({ size: Schema.Int, contentType: Schema.String }),
);

const upload = Xrpc.procedure("com.example.blobs.upload", {
  input: Xrpc.bytes("image/*"),
  output: uploadResult,
});

const replace = Xrpc.procedure("com.example.blobs.replace", {
  input: Xrpc.bytes("image/png"),
  output: uploadResult,
});

const download = Xrpc.query("com.example.blobs.download", {
  output: Xrpc.bytes("*/*"),
});

const Blobs = XrpcServer.group(
  "blobs",
  upload,
  replace,
  download,
).requireAccount(download);

class UploadData extends Context.Service<UploadData, Uint8Array>()(
  "test/UploadData",
) {}

class DownloadLabel extends Context.Service<DownloadLabel, string>()(
  "test/DownloadLabel",
) {}

const wait = (signal: Latch.Latch) =>
  signal.await.pipe(Effect.timeout("2 seconds"));

const encodeText = (value: string) => new TextEncoder().encode(value);

function withFetch<A, E, R>(test: Effect.Effect<A, E, R>, transport: Fetch) {
  return test.pipe(
    withXrpcClient,
    Effect.provideService(FetchHttpClient.Fetch, transport),
  );
}

const receiveUpload = Effect.fnUntraced(function* <E>({
  input,
}: {
  readonly input: Xrpc.ByteBody<E>;
}) {
  const size = yield* Stream.runFold(
    input.body,
    () => 0,
    (total, chunk) => total + chunk.length,
  );

  return { size, contentType: input.contentType };
});

function blobRoutes(released: Latch.Latch) {
  const serveDownload = Effect.fnUntraced(function* () {
    yield* Effect.addFinalizer(() => released.open);

    const body = Stream.fromEffect(
      Effect.gen(function* () {
        const { did } = yield* XrpcServer.CurrentAccount;

        return encodeText(`${yield* DownloadLabel} ${did}`);
      }),
    ).pipe(Stream.concat(Stream.never));

    return { body, contentType: "text/plain; charset=utf-8" };
  });

  const routes = XrpcServer.layer(Blobs, (builder) =>
    builder
      .handle(upload, receiveUpload)
      .handle(replace, receiveUpload)
      .handle(download, serveDownload),
  );

  expectTypeOf<Layer.Services<typeof routes>>().toEqualTypeOf<
    DownloadLabel | HttpRouter.HttpRouter | XrpcServer.AccountVerifier
  >();

  const auth = Layer.succeed(XrpcServer.AccountVerifier, {
    verify: Effect.fnUntraced(function* ({
      headers,
    }: XrpcServer.AccountRequest) {
      if (headers["authorization"] !== "DPoP fixture")
        return yield* new XrpcServer.AccountChallenge({
          reason: "MissingCredentials",
          nonce: "test-nonce",
        });

      return {
        account: { did: "did:plc:fixture", scopes: ["atproto"] },
        nonce: "next-nonce",
      };
    }),
  });

  return routes.pipe(
    Layer.provide(auth),
    Layer.provide(Layer.succeed(DownloadLabel, "download")),
    Layer.provide(HttpServer.layerServices),
  );
}

const withBlobs = <A, E, R>(
  test: (fixture: {
    readonly send: (
      request: Request,
    ) => Effect.Effect<Response, WebFixtureError>;
    readonly sent: ReadonlyArray<Request>;
    readonly responses: ReadonlyArray<Response>;
    readonly released: Latch.Latch;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const released = yield* Latch.make();
      const sent: Array<Request> = [];
      const responses: Array<Response> = [];

      const app = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(blobRoutes(released))),
        (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
      );

      const send = (request: Request) => web(() => app.handler(request));

      const transport: Fetch = (input, init) => {
        const request = new Request(input, init);
        request.headers.set("authorization", "DPoP fixture");
        sent.push(request);

        return app.handler(request).then((response) => {
          responses.push(response);

          return response;
        });
      };

      return yield* withFetch(
        test({ send, sent, responses, released }),
        transport,
      );
    }),
  );

it("replays buffered uploads and refuses a consumed stream before dispatch", () =>
  Effect.runPromise(
    withBlobs(({ send }) =>
      Effect.gen(function* () {
        const client = yield* XrpcClient.fromSession({
          origin,
          send: Effect.fnUntraced(function* (url: string, init: RequestInit) {
            const first = new Request(url, init);
            const buffer = yield* web(first.arrayBuffer.bind(first));
            expect(new Uint8Array(buffer)).toEqual(data);

            const response = yield* send(new Request(url, init));
            response.headers.set("DPoP-Nonce", "next-nonce");

            return response;
          }),
        });

        const body = Stream.fromIteratorSucceed([data].values());
        yield* Stream.runDrain(body);

        const refused = yield* Effect.flip(
          client.procedure(upload, {
            // @ts-expect-error -- JavaScript callers can still pass a one-shot body.
            input: { body, contentType: png },
          }),
        );

        expect(refused).toMatchObject({
          _tag: "XrpcSessionTransportError",
          reason: { _tag: "RequestBody" },
        });

        const result = yield* client.procedure(upload, {
          input: { body: data, contentType: png },
        });

        expect(result).toEqual({ contentType: png, size: data.length });
      }),
    ),
  ));

it("streams fixed and wildcard uploads through shared descriptors", () =>
  Effect.runPromise(
    withBlobs(({ sent }) =>
      Effect.gen(function* () {
        const xrpc = yield* XrpcClient.Client;

        const release = vi.fn();

        const call = xrpc.procedure(upload, {
          origin,
          input: {
            body: Stream.fromEffect(
              Effect.acquireRelease(UploadData, () => Effect.sync(release)),
            ),
            contentType: png,
            contentLength: 3,
          },
        });

        expectTypeOf<
          Effect.Services<typeof call>
        >().toEqualTypeOf<UploadData>();
        expect(yield* Effect.provideService(call, UploadData, data)).toEqual({
          contentType: png,
          size: 3,
        });

        expect(release).toHaveBeenCalledOnce();

        const openBody = vi.fn(() => Stream.make(data, data));

        const fixed = yield* xrpc.procedure(replace, {
          origin,
          input: {
            get body() {
              return openBody();
            },
          },
        });

        expect(fixed).toEqual({ size: 6, contentType: "image/png" });
        expect(openBody).toHaveBeenCalledOnce();
        expect(Arr.map(sent, ({ url }) => new URL(url).pathname)).toEqual([
          uploadPath,
          fixedPath,
        ]);
      }),
    ),
  ));

it.each([undefined, "image/*", "image/png; charset", "text/plain"])(
  "rejects invalid wildcard upload Content-Type %s without consuming the body",
  (contentType) =>
    Effect.runPromise(
      withBlobs(({ send }) =>
        Effect.gen(function* () {
          const headers =
            contentType === undefined ? {} : { "content-type": contentType };

          const request = new Request(origin + uploadPath, {
            method: "POST",
            body: data,
            headers,
          });

          const response = yield* send(request);
          expect(response.status).toBe(415);
          expect(yield* web(() => response.json())).toEqual({
            error: "UnsupportedMediaType",
          });
          expect(request.bodyUsed).toBe(false);
        }),
      ),
    ),
);

it("rejects invalid upload metadata before dispatch or reading the source", () =>
  Effect.runPromise(
    withBlobs(({ sent }) =>
      Effect.gen(function* () {
        const xrpc = yield* XrpcClient.Client;
        const pull = vi.fn(() => data);
        const body = Stream.fromEffect(Effect.sync(pull));

        const rejected = yield* Effect.forEach(
          [
            { body, contentType: "text/plain" },
            { body, contentType: "image/*" },
            { body, contentType: png, contentLength: -1 },
            { body, contentType: png, contentLength: 1.5 },
            {
              body,
              contentType: png,
              contentLength: Number.MAX_SAFE_INTEGER + 1,
            },
          ],
          (input) => Effect.flip(xrpc.procedure(upload, { origin, input })),
        );

        for (const error of rejected) {
          expect(error).toMatchObject({
            _tag: "XrpcRequestError",
            reason: "input",
          });
          expect(error).toHaveProperty("cause", expect.any(Schema.SchemaError));
        }

        const invalid = Xrpc.procedure(replace.nsid, {
          input: { ...replace.input, mediaType: "invalid" },
        });

        const invalidType = yield* Effect.flip(
          xrpc.procedure(invalid, { origin, input: { body } }),
        );

        expect(invalidType).toMatchObject({
          _tag: "XrpcRequestError",
          reason: "input",
        });
        expect(invalidType).toHaveProperty(
          "cause",
          expect.any(Schema.SchemaError),
        );

        expect(sent).toHaveLength(0);
        expect(pull).not.toHaveBeenCalled();
      }),
    ),
  ));

it("streams a protected handler's account and closes its request scope when the client takes one chunk", () =>
  Effect.runPromise(
    withBlobs(({ sent, responses, released }) =>
      Effect.gen(function* () {
        const xrpc = yield* XrpcClient.Client;
        const call = xrpc.query(download, { origin });
        expectTypeOf(call).toEqualTypeOf<
          Effect.Effect<
            Xrpc.ByteBody<XrpcClient.ResponseError>,
            XrpcClient.UnaryError<never>,
            Scope.Scope
          >
        >();
        const opened = yield* call;
        expect(sent[0]?.headers.get("accept")).toBe("*/*");
        expect(new URL(sent[0]?.url ?? origin).pathname).toBe(downloadPath);
        expect(opened.contentType).toBe("text/plain; charset=utf-8");
        expect(responses[0]?.headers.get("dpop-nonce")).toBe("next-nonce");
        expect(released.isOpen()).toBe(false);

        const chunks = yield* Stream.runCollect(Stream.take(opened.body, 1));
        expect(chunks).toEqual([encodeText("download did:plc:fixture")]);
        yield* wait(released);
        expect(sent[0]?.signal.aborted).toBe(true);
        const secondRead = yield* Effect.flip(Stream.runDrain(opened.body));
        expect(secondRead).toMatchObject({
          _tag: "XrpcResponseError",
          reason: "body",
        });
        expect(sent).toHaveLength(1);
      }),
    ),
  ));

it("releases a server response when the client leaves its scope without reading", () =>
  Effect.runPromise(
    withBlobs(({ released, sent }) =>
      Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const xrpc = yield* XrpcClient.Client;
            const opened = yield* xrpc.query(download, { origin });
            expect(opened.contentType).toBe("text/plain; charset=utf-8");
            expect(sent[0]?.signal.aborted).toBe(false);
          }),
        );
        yield* wait(released);
        expect(sent[0]?.signal.aborted).toBe(true);
      }),
    ),
  ));

function downloadTransport(
  pulled: Latch.Latch,
  mode: "hold" | "done" | "fail",
  contentType?: string,
) {
  let signal: RequestInit["signal"];
  const cancel = vi.fn();

  const pull = vi.fn(
    (controller: ReadableStreamDefaultController<Uint8Array>) => {
      pulled.openUnsafe();

      if (mode === "fail")
        controller.error({ message: "fixture body failure" });

      if (mode === "done") {
        controller.enqueue(data);
        controller.close();
      }
    },
  );

  const transport: Fetch = (_input, init) => {
    signal = init?.signal;
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });

    return respond(
      new Response(body, {
        headers:
          contentType === undefined
            ? {}
            : { "content-type": contentType, "content-length": "3" },
      }),
    );
  };

  return { transport, aborted: () => signal?.aborted, cancel, pull };
}

const pngDownload = Xrpc.query("com.example.blobs.png", {
  output: Xrpc.bytes("image/png"),
});

it.each([
  undefined,
  "text/plain",
  "image/*",
  "image/png; broken",
  "image/png, image/gif",
])(
  "rejects download Content-Type %s and closes the failed attempt before pulling",
  (contentType) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pulled = yield* Latch.make();
          const fixture = downloadTransport(pulled, "hold", contentType);

          const error = yield* withFetch(
            Effect.flatMap(XrpcClient.Client, (xrpc) =>
              Effect.flip(xrpc.query(pngDownload, { origin })),
            ),
            fixture.transport,
          );

          expect(error).toMatchObject({
            _tag: "XrpcResponseError",
            reason: "media-type",
            status: 200,
          });
          expect(fixture.aborted()).toBe(true);
          expect(fixture.pull).not.toHaveBeenCalled();
        }),
      ),
    ),
);

it("opens a download without pulling and aborts it when the owning scope closes unread", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const pulled = yield* Latch.make();
      const fixture = downloadTransport(pulled, "hold", png);

      const opened = yield* Effect.scoped(
        withFetch(
          Effect.gen(function* () {
            const xrpc = yield* XrpcClient.Client;
            const result = yield* xrpc.query(pngDownload, { origin });
            expect(result).toMatchObject({
              contentType: png,
              contentLength: 3,
            });
            expect(fixture.aborted()).toBe(false);

            return result;
          }),
          fixture.transport,
        ),
      );

      expect(fixture.aborted()).toBe(true);
      const error = yield* Effect.flip(Stream.runDrain(opened.body));
      expect(error).toMatchObject({
        _tag: "XrpcResponseError",
        reason: "body",
      });
      expect(fixture.pull).not.toHaveBeenCalled();
    }),
  ));

it.each(["done", "fail"] as const)(
  "closes a %s download body inside the still-open caller scope",
  (mode) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pulled = yield* Latch.make();
          const fixture = downloadTransport(pulled, mode, png);

          const opened = yield* withFetch(
            Effect.flatMap(XrpcClient.Client, (xrpc) =>
              xrpc.query(pngDownload, { origin }),
            ),
            fixture.transport,
          );

          const result = yield* Effect.result(Stream.runCollect(opened.body));
          expect(
            Result.isFailure(result) ? result.failure._tag : result._tag,
          ).toBe(mode === "done" ? "Success" : "XrpcResponseError");
          expect(
            Result.isSuccess(result) ? result.success : result.failure,
          ).toMatchObject(
            mode === "done" ? [data] : { reason: "body", status: 200 },
          );

          expect(fixture.aborted()).toBe(true);
        }),
      ),
    ),
);

it.each(["0", "3"])(
  "checks an empty HTTP response with reported length %s",
  (contentLength) =>
    Effect.runPromise(
      Effect.scoped(
        withFetch(
          Effect.gen(function* () {
            const xrpc = yield* XrpcClient.Client;
            const opened = yield* xrpc.query(pngDownload, { origin });

            const result = yield* Effect.result(Stream.runCollect(opened.body));
            expect(
              Result.isFailure(result) ? result.failure._tag : result._tag,
            ).toBe(contentLength === "0" ? "Success" : "XrpcResponseError");
            expect(
              Result.isSuccess(result) ? result.success : result.failure,
            ).toMatchObject(contentLength === "0" ? [] : { reason: "body" });
          }),
          () =>
            respond(
              new Response(null, {
                headers: {
                  "content-type": png,
                  "content-length": contentLength,
                },
              }),
            ),
        ),
      ),
    ),
);

it("cancels a pending download read and aborts the attempt when the reader fiber is interrupted", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const pulled = yield* Latch.make();
        const fixture = downloadTransport(pulled, "hold", png);

        const opened = yield* withFetch(
          Effect.flatMap(XrpcClient.Client, (xrpc) =>
            xrpc.query(pngDownload, { origin }),
          ),
          fixture.transport,
        );

        const reader = yield* Effect.forkChild(Stream.runDrain(opened.body));
        yield* wait(pulled);
        expect(fixture.aborted()).toBe(false);
        yield* Fiber.interrupt(reader);
        const exit = yield* Fiber.await(reader);
        expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(
          true,
        );
        expect(fixture.cancel).toHaveBeenCalledOnce();
        expect(fixture.aborted()).toBe(true);
      }),
    ),
  ));

function uploadTransport(entered: Latch.Latch, mode: "reject" | "hold") {
  let signal: RequestInit["signal"];

  const transport: Fetch = (input, init) => {
    const request = new Request(input, init);
    signal = request.signal;
    const reader = request.body?.getReader();

    assert.isDefined(reader, "Expected a streaming request body");

    const exchange = Effect.gen(function* () {
      const first = yield* web(() => reader.read());
      expect(first.value).toEqual(data);
      yield* entered.open;

      if (mode === "hold") return yield* Effect.never;

      return Response.json({ error: "BlobTooLarge" }, { status: 413 });
    }).pipe(Effect.ensuring(Effect.sync(() => reader.releaseLock())));

    return Effect.runPromise(exchange, { signal });
  };

  return { transport, aborted: () => signal?.aborted };
}

const uploadCall = (released: Latch.Latch) =>
  Effect.flatMap(XrpcClient.Client, (xrpc) =>
    xrpc.procedure(upload, {
      origin,
      input: {
        contentType: png,
        body: Stream.make(data).pipe(
          Stream.concat(Stream.never),
          Stream.ensuring(released.open),
        ),
      },
    }),
  );

it("releases an unfinished upload when the server responds with an early rejection", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const entered = yield* Latch.make();
      const released = yield* Latch.make();
      const fixture = uploadTransport(entered, "reject");

      const error = yield* Effect.flip(
        withFetch(uploadCall(released), fixture.transport),
      );

      expect(error).toMatchObject({
        _tag: "XrpcRemoteError",
        status: 413,
        reason: { _tag: "Undeclared", code: "BlobTooLarge" },
      });
      yield* wait(released);
      expect(fixture.aborted()).toBe(true);
    }),
  ));

it("releases an unfinished upload when the call is interrupted before response headers", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const entered = yield* Latch.make();
      const released = yield* Latch.make();
      const fixture = uploadTransport(entered, "hold");

      const call = yield* Effect.forkChild(
        withFetch(uploadCall(released), fixture.transport),
      );

      yield* wait(entered);
      expect(fixture.aborted()).toBe(false);
      yield* Fiber.interrupt(call);
      const exit = yield* Fiber.await(call);
      expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(
        true,
      );
      yield* wait(released);
      expect(fixture.aborted()).toBe(true);
    }),
  ));

it.each([
  "producer",
  "finalizer",
  "early release",
  "request",
  "body effect",
] as const)(
  "logs a download %s defect with the NSID and preserves it for the host",
  (stage) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const group = XrpcServer.group("broken", download);
        const defect = Effect.die("late defect");

        const run = Effect.fnUntraced(function* () {
          if (stage === "request") yield* Effect.addFinalizer(() => defect);

          if (stage === "body effect")
            return {
              contentType: "image/png",
              body: Stream.fromEffect(
                Effect.addFinalizer(() => defect).pipe(Effect.as(data)),
              ),
            };

          const body = Stream.make(data).pipe(
            stage === "producer"
              ? Stream.concat(Stream.fromEffect(defect))
              : Stream.ensuring(stage === "request" ? Effect.void : defect),
          );

          return { contentType: "image/png", body };
        });

        const routes = XrpcServer.layer(group, (builder) =>
          builder.handle(download, run),
        );

        const logs: Array<unknown> = [];

        const logger = Logger.make(({ message, fiber }) => {
          if (Arr.ensure(message).includes("XRPC download stream failed"))
            logs.push(fiber.getRef(References.CurrentLogAnnotations));
        });

        const result = yield* Effect.gen(function* () {
          const app = yield* HttpRouter.toHttpEffect(routes);

          const response = yield* app.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              HttpServerRequest.fromWeb(
                new Request(new URL(downloadPath, origin)),
              ),
            ),
          );

          assert(Predicate.isTagged(response.body, "Stream"));

          const stream = response.body.stream.pipe(Stream.orDie);

          if (stage === "early release") {
            const pull = yield* Stream.toPull(stream);
            yield* pull;

            return;
          }

          yield* Stream.runDrain(stream);
        }).pipe(Effect.scoped, Effect.withLogger(logger), Effect.exit);

        assert(Exit.isFailure(result));
        expect(Cause.squash(result.cause)).toBe("late defect");
        expect(logs).toMatchObject([{ nsid: download.nsid }]);
      }),
    ),
);
