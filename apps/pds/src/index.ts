import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { Config, Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

const PdsConfig = Config.all({
  hostname: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("PORT").pipe(Config.withDefault(9001)),
  instance: Config.String("PDS_INSTANCE").pipe(Config.withDefault("a")),
});

const main = Effect.gen(function* () {
  const { hostname, port, instance } = yield* PdsConfig;

  const Health = HttpRouter.add(
    "GET",
    "/health",
    HttpServerResponse.jsonUnsafe({ service: "pds", instance }),
  );

  return HttpRouter.serve(Health).pipe(
    Layer.provide(BunHttpServer.layer({ hostname, port })),
  );
}).pipe(Layer.unwrap, Layer.launch);

BunRuntime.runMain(main);
