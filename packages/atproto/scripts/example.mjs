/* oxlint-disable effecttsgo/unstable-api-usage -- This compiled package example uses the pinned Effect HTTP Web handler and Fetch services. */
import { Console, Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";

/** @type {typeof import("../src/index.js")} */
const { Xrpc, XrpcBody, XrpcClient, XrpcGroup, XrpcServer } =
  await import("effect-atproto");

const status = Xrpc.query("com.example.service.getStatus", {
  output: XrpcBody.json(Schema.Struct({ ready: Schema.Boolean })),
});

const api = XrpcGroup.make("status", status);

const handlers = XrpcServer.handlers(api, (builder) =>
  builder.handle(status, () => Effect.succeed({ ready: true })),
);

const routes = XrpcServer.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(HttpServer.layerServices),
);

const client = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const app = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(routes)),
        (handler) => Effect.promise(() => handler.dispose()),
      );

      const ready = yield* Effect.gen(function* () {
        const xrpc = yield* XrpcClient;

        return yield* xrpc.query(status, { origin: "https://status.test" });
      }).pipe(
        // oxlint-disable-next-line effecttsgo/strict-effect-provide -- The example is an entry point and selects its HTTP transport here.
        Effect.provide(client),
        Effect.provideService(FetchHttpClient.Fetch, (input, init) =>
          app.handler(new Request(input, init)),
        ),
      );

      yield* Console.log(ready);
    }),
  ),
);
