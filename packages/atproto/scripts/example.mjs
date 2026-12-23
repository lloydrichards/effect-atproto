import { Console, Data, Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";

/** @type {typeof import("../src/index.js")} */
const { Xrpc, XrpcClient, XrpcServer } = await import("effect-atproto");

class DisposalError extends Data.TaggedError("DisposalError") {}

const status = Xrpc.query("com.example.service.getStatus", {
  output: Xrpc.json(Schema.Struct({ ready: Schema.Boolean })),
});

const api = XrpcServer.group("status", status);

const handlers = XrpcServer.handlers(api, (builder) =>
  builder.handle(status, () => Effect.succeed({ ready: true })),
);

const routes = XrpcServer.layer(api).pipe(
  Layer.provide(handlers),
  Layer.provide(HttpServer.layerServices),
);

const client = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

const queryStatus = Effect.scoped(
  Effect.gen(function* () {
    const app = yield* Effect.acquireRelease(
      Effect.sync(() => HttpRouter.toWebHandler(routes)),
      (handler) =>
        Effect.tryPromise({
          try: () => handler.dispose(),
          catch: (cause) => new DisposalError({ cause }),
        }).pipe(Effect.orDie),
    );

    const ready = yield* XrpcClient.query(status, {
      origin: "https://status.test",
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, (input, init) =>
        app.handler(new Request(input, init)),
      ),
    );

    yield* Console.log(ready);
  }),
);

await Effect.runPromise(queryStatus.pipe(Effect.provide(client)));
