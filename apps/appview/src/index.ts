import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { XrpcClient } from "@effect-atproto/core";
import { Config, Data, Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServerResponse } from "effect/http";
import { Socket } from "effect/socket";
import { serverPostTelemetry } from "../../../infra/PostTelemetry.js";
import { postTraceContext } from "../../../infra/PostTraceContext.js";
import { AppViewRoutes, ingestion } from "./AppView.js";
import { AppViewStore } from "./Store.js";

const AppViewConfig = Config.all({
  hostname: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("PORT").pipe(Config.withDefault(9004)),
  relayOrigin: Config.String("RELAY_ORIGIN").pipe(
    Config.withDefault("http://127.0.0.1:9003"),
  ),
  database: Config.option(Config.NonEmptyString("APPVIEW_DB")),
  clientOrigin: Config.String("CLIENT_ORIGIN").pipe(
    Config.withDefault("http://127.0.0.1:3000"),
  ),
});

class InvalidRelayOrigin extends Data.TaggedError("AppViewInvalidRelayOrigin")<{
  readonly cause?: Redacted.Redacted<Schema.SchemaError>;
}> {
  override readonly message =
    "RELAY_ORIGIN must be an absolute HTTP(S) origin without credentials, path, query, or fragment.";
}

const main = Effect.gen(function* () {
  const { hostname, port, relayOrigin, database, clientOrigin } =
    yield* AppViewConfig;

  const Health = HttpRouter.add(
    "GET",
    "/health",
    HttpServerResponse.jsonUnsafe({ service: "appview", relayOrigin }),
  );

  const server = BunHttpServer.layer({ hostname, port });

  if (Option.isNone(database))
    return HttpRouter.serve(Health).pipe(Layer.provide(server));

  const url = yield* Schema.decodeEffect(Schema.URLFromString)(
    relayOrigin,
  ).pipe(
    Effect.mapError(
      (cause) => new InvalidRelayOrigin({ cause: Redacted.make(cause) }),
    ),
  );

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.href !== url.origin + "/"
  )
    return yield* new InvalidRelayOrigin({});

  const store = AppViewStore.layer(url.origin).pipe(
    Layer.provide(SqliteClient.layer({ filename: database.value })),
  );

  const worker = ingestion(url.origin).pipe(
    Layer.provide(XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );

  const Cors = HttpRouter.cors({
    allowedOrigins: [clientOrigin],
    allowedMethods: ["GET"],
    allowedHeaders: ["b3", "traceparent"],
  });

  const routes = Layer.mergeAll(Health, AppViewRoutes, Cors).pipe(
    Layer.provide(worker),
    Layer.provide(store),
  );

  return HttpRouter.serve(routes).pipe(Layer.provide(server));
}).pipe(
  Layer.unwrap,
  Layer.provide([serverPostTelemetry("appview"), postTraceContext]),
  Layer.launch,
);

BunRuntime.runMain(main);
