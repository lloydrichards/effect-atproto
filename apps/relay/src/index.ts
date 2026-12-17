import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { Config, Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

const RelayConfig = Config.all({
  hostname: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("PORT").pipe(Config.withDefault(9003)),
  pdsOrigins: Config.Array(Schema.Trim, "PDS_ORIGINS").pipe(
    Config.withDefault(["http://127.0.0.1:9001", "http://127.0.0.1:9002"]),
  ),
});

const main = Effect.gen(function* () {
  const { hostname, port, pdsOrigins } = yield* RelayConfig;

  const Health = HttpRouter.add(
    "GET",
    "/health",
    HttpServerResponse.jsonUnsafe({ service: "relay", pdsOrigins }),
  );

  return HttpRouter.serve(Health).pipe(
    Layer.provide(BunHttpServer.layer({ hostname, port })),
  );
}).pipe(Layer.unwrap, Layer.launch);

BunRuntime.runMain(main);
