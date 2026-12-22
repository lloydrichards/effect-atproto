import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { XrpcClient } from "effect-atproto";
import { Array as Arr, Config, Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServerResponse } from "effect/http";
import { Socket } from "effect/socket";
import { serverPostTelemetry } from "../../../infra/PostTelemetry.js";
import { postTraceContext } from "../../../infra/PostTraceContext.js";
import { ingestion, RelayRoutes } from "./Relay.js";
import { decodeSources } from "./Sources.js";
import { RelayStore } from "./Store.js";

const RelayConfig = Config.all({
  hostname: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("PORT").pipe(Config.withDefault(9003)),
  pdsOrigins: Config.Array(Schema.Trim, "PDS_ORIGINS").pipe(
    Config.withDefault(["http://127.0.0.1:9001", "http://127.0.0.1:9002"]),
  ),
  sources: Config.option(Config.String("RELAY_SOURCES")),
});

const health = (pdsOrigins: ReadonlyArray<string>) =>
  HttpRouter.add(
    "GET",
    "/health",
    HttpServerResponse.jsonUnsafe({ service: "relay", pdsOrigins }),
  );

const main = Effect.gen(function* () {
  const config = yield* RelayConfig;

  const server = BunHttpServer.layer({
    hostname: config.hostname,
    port: config.port,
    websocket: { closeOnBackpressureLimit: true },
  });

  if (Option.isNone(config.sources)) {
    return HttpRouter.serve(health(config.pdsOrigins)).pipe(
      Layer.provide(server),
    );
  }

  const sources = yield* decodeSources(config.sources.value);
  const database = yield* Config.NonEmptyString("RELAY_DB");

  const store = RelayStore.layer(sources).pipe(
    Layer.provide(SqliteClient.layer({ filename: database })),
  );

  const upstream = ingestion(sources).pipe(
    Layer.provide(XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );

  const routes = Layer.merge(
    health(Arr.dedupe(Arr.map(sources, (source) => source.origin))),
    RelayRoutes,
  ).pipe(Layer.provide(upstream), Layer.provide(store));

  return HttpRouter.serve(routes).pipe(Layer.provide(server));
}).pipe(
  Layer.unwrap,
  Layer.provide([serverPostTelemetry("relay"), postTraceContext]),
  Layer.launch,
);

BunRuntime.runMain(main);
