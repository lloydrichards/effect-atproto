import { Secp256k1Keypair } from "@atproto/crypto";
import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { Config, Data, Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { localSession } from "./pds/LocalSession.js";
import { PdsRepository } from "./pds/Repository.js";
import { PdsRoutes } from "./pds/Routes.js";

const PdsConfig = Config.all({
  hostname: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("PORT").pipe(Config.withDefault(9001)),
  instance: Config.String("PDS_INSTANCE").pipe(Config.withDefault("a")),
});

const RepositoryConfig = Config.all({
  database: Config.option(Config.String("PDS_DB")),
  did: Config.option(Config.String("PDS_DID")),
  signingKey: Config.option(Config.Redacted("PDS_SIGNING_KEY")),
  writeToken: Config.option(Config.Redacted("PDS_WRITE_TOKEN")),
});

class PdsConfigError extends Data.TaggedError("PdsConfigError")<{
  readonly message: string;
}> {}

const protocolRoutes = Effect.fn("Pds.protocolRoutes")(function* (
  hostname: string,
) {
  const settings = yield* RepositoryConfig;
  if (
    Option.isNone(settings.database) &&
    Option.isNone(settings.did) &&
    Option.isNone(settings.signingKey) &&
    Option.isNone(settings.writeToken)
  ) {
    return Layer.empty;
  }

  const provisioned = Option.all(settings);
  if (Option.isNone(provisioned))
    return yield* new PdsConfigError({
      message:
        "Set PDS_DB, PDS_DID, PDS_SIGNING_KEY, and PDS_WRITE_TOKEN together.",
    });
  const { database, did, signingKey, writeToken } = provisioned.value;

  if (
    hostname !== "127.0.0.1" &&
    hostname !== "::1" &&
    hostname !== "localhost"
  )
    return yield* new PdsConfigError({
      message: "Test-account writes require a loopback HOST.",
    });
  if (!/^did:[a-z]+:[a-zA-Z0-9._:%-]+$/.test(did))
    return yield* new PdsConfigError({
      message: "PDS_DID must be an account DID.",
    });
  if (!/^[a-fA-F0-9]{64}$/.test(Redacted.value(writeToken)))
    return yield* new PdsConfigError({
      message: "PDS_WRITE_TOKEN must contain 32 random bytes in hex.",
    });
  const key = yield* Effect.tryPromise({
    try: () => Secp256k1Keypair.import(Redacted.value(signingKey)),
    catch: () =>
      new PdsConfigError({
        message: "PDS_SIGNING_KEY must be a hex secp256k1 private key.",
      }),
  });
  const repository = PdsRepository.layer({ did, key }).pipe(
    // oxlint-disable-next-line effecttsgo/unstable-api-usage -- Select the pinned Bun SQLite adapter at the entry point.
    Layer.provide(SqliteClient.layer({ filename: database })),
  );
  yield* Effect.logInfo("Provisioned local PDS").pipe(
    Effect.annotateLogs({ did, signingKeyDid: key.did() }),
  );
  return PdsRoutes.pipe(
    Layer.provide([repository, localSession(did, writeToken)]),
  );
});

const main = Effect.gen(function* () {
  const { hostname, port, instance } = yield* PdsConfig;
  const Health = HttpRouter.add(
    "GET",
    "/health",
    HttpServerResponse.jsonUnsafe({ service: "pds", instance }),
  );
  const Protocol = yield* protocolRoutes(hostname);

  return HttpRouter.serve(Layer.merge(Health, Protocol)).pipe(
    Layer.provide(BunHttpServer.layer({ hostname, port })),
  );
}).pipe(Layer.unwrap, Layer.launch);

BunRuntime.runMain(main);
