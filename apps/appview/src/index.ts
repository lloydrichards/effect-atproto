import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { Config, Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

const AppViewConfig = Config.all({
  hostname: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("PORT").pipe(Config.withDefault(9004)),
  relayOrigin: Config.String("RELAY_ORIGIN").pipe(
    Config.withDefault("http://127.0.0.1:9003"),
  ),
});

const main = Effect.gen(function* () {
  const { hostname, port, relayOrigin } = yield* AppViewConfig;

  const Health = HttpRouter.add(
    "GET",
    "/health",
    HttpServerResponse.jsonUnsafe({ service: "appview", relayOrigin }),
  );

  return HttpRouter.serve(Health).pipe(
    Layer.provide(BunHttpServer.layer({ hostname, port })),
  );
}).pipe(Layer.unwrap, Layer.launch);

BunRuntime.runMain(main);
