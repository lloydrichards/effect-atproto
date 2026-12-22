// https://atproto.com/specs/xrpc — binary request and response bodies.
// A real HTTP connection can split or coalesce chunks and must propagate cancellation.
import { BunHttpServer } from "@effect/platform-bun";
import {
  Array as Arr,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { expect, it } from "vitest";
import {
  Sync,
  Xrpc,
  XrpcBody,
  XrpcClient,
  XrpcGroup,
  XrpcServer,
} from "../../src/index.js";

const binary = XrpcBody.bytes("application/octet-stream");

const upload = Xrpc.procedure("com.example.files.upload", {
  input: binary,
  output: XrpcBody.json(Schema.Struct({ size: Schema.Int })),
});

const download = Xrpc.query("com.example.files.download", { output: binary });
const files = XrpcGroup.make("files", upload, download);

function fileRoutes(
  stored: Deferred.Deferred<Uint8Array>,
  released: Deferred.Deferred<void>,
) {
  const handlers = XrpcServer.handlers(files, (builder) =>
    builder
      .handle(upload, ({ input }) =>
        Effect.gen(function* () {
          const chunks = yield* Stream.runCollect(input.body);

          const bytes = Uint8Array.from(Arr.flatMap(chunks, Arr.fromIterable));

          yield* Deferred.succeed(stored, bytes);

          return { size: bytes.length };
        }),
      )
      .handle(download, () =>
        Effect.gen(function* () {
          const bytes = yield* Deferred.await(stored);

          return {
            body: Stream.make(bytes).pipe(
              Stream.concat(Stream.never),
              Stream.ensuring(Deferred.succeed(released, undefined)),
            ),
          };
        }),
      ),
  );

  return XrpcServer.layer(files).pipe(Layer.provide(handlers));
}

const serve = Effect.fnUntraced(function* (
  routes: ReturnType<typeof fileRoutes>,
) {
  const server = yield* Layer.build(
    HttpRouter.serve(routes, {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(
        BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }),
      ),
    ),
  );

  return HttpServer.formatAddress(
    Context.get(server, HttpServer.HttpServer).address,
  );
});

it("uploads bytes over HTTP and releases the server stream when the reader stops early", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const released = yield* Deferred.make<void>();
      const stored = yield* Deferred.make<Uint8Array>();

      const origin = yield* serve(fileRoutes(stored, released));
      const client = yield* XrpcClient;
      const body = Stream.make(Uint8Array.of(1, 2), Uint8Array.of(3, 4, 5));

      const saved = yield* client.procedure(upload, {
        origin,
        input: { body },
      });

      expect(saved.size).toBe(5);
      const opened = yield* client.query(download, { origin });
      expect(opened.contentType).toBe(binary.mediaType);
      expect(yield* Deferred.isDone(released)).toBe(false);

      const bytes = yield* opened.body.pipe(
        Stream.flatMap((chunk) => Stream.fromIterable(chunk)),
        Stream.take(5),
        Stream.runCollect,
      );

      expect(bytes).toEqual([1, 2, 3, 4, 5]);
      yield* Deferred.await(released).pipe(Effect.timeout("3 seconds"));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
    ),
  ));

// ../../lexicons/com.atproto.sync.getBlob.json
it("releases the PDS stream when the blob reader is interrupted inside its scope", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const released = yield* Deferred.make<void>();
      const received = yield* Deferred.make<void>();
      const blobs = XrpcGroup.make("blobs", Sync.getBlob);

      const handlers = XrpcServer.handlers(blobs, (builder) =>
        builder.handle(
          Sync.getBlob,
          () =>
            Effect.succeed({
              contentType: "application/octet-stream",
              body: Stream.make(Uint8Array.of(1)).pipe(
                Stream.concat(Stream.never),
                Stream.ensuring(Deferred.succeed(released, undefined)),
              ),
            }),
          {
            errorStatus: {
              BlobNotFound: 400,
              RepoNotFound: 400,
              RepoTakendown: 400,
              RepoSuspended: 400,
              RepoDeactivated: 400,
            },
          },
        ),
      );

      const origin = yield* serve(
        XrpcServer.layer(blobs).pipe(Layer.provide(handlers)),
      );

      const client = yield* XrpcClient;

      const blobResponse = yield* client.query(Sync.getBlob, {
        origin,
        params: {
          did: "did:plc:z72i7hdynmk6r22z27h6tvur",
          cid: "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe",
        },
      });

      const reader = yield* Effect.forkChild(
        Stream.runForEach(blobResponse.body, () =>
          Deferred.succeed(received, undefined),
        ),
      );

      yield* Deferred.await(received).pipe(Effect.timeout("3 seconds"));
      expect(yield* Deferred.isDone(released)).toBe(false);
      yield* Fiber.interrupt(reader);
      const exit = yield* Fiber.await(reader);
      expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(
        true,
      );
      yield* Deferred.await(released).pipe(Effect.timeout("3 seconds"));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
    ),
  ));
