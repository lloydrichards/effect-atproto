import { Secp256k1Keypair } from "@atproto/crypto";
import { BunHttpServer, BunRuntime } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { SignedRepo, Syntax } from "@effect-atproto/core";
import {
  Array as Arr,
  Config,
  Data,
  Effect,
  Layer,
  Option,
  Predicate,
  Record as Rec,
  Redacted,
  Schema,
  String as Text,
} from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { serverPostTelemetry } from "../../../infra/PostTelemetry.js";
import { postTraceContext } from "../../../infra/PostTraceContext.js";
import { localSession } from "./pds/LocalSession.js";
import { PdsRepository } from "./pds/Repository.js";
import { PdsRoutes } from "./pds/Routes.js";

const PdsConfig = Config.all({
  hostname: Config.String("HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("PORT").pipe(Config.withDefault(9001)),
  instance: Config.String("PDS_INSTANCE").pipe(Config.withDefault("a")),
  clientOrigin: Config.String("CLIENT_ORIGIN").pipe(
    Config.withDefault("http://127.0.0.1:3000"),
  ),
});

const RepositoryConfig = Config.all({
  database: Config.option(Config.String("PDS_DB")),
  did: Config.option(Config.String("PDS_DID")),
  signingKey: Config.option(Config.Redacted("PDS_SIGNING_KEY")),
  writeToken: Config.option(Config.Redacted("PDS_WRITE_TOKEN")),
  oauthPort: Config.option(Config.Port("PDS_OAUTH_PORT")),
  password: Config.option(Config.Redacted("PDS_PASSWORD")),
  handle: Config.option(Config.String("PDS_HANDLE")),
});

class PdsConfigError extends Data.TaggedError("PdsConfigError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const isHandle = Schema.is(Syntax.Handle);
const isDid = Schema.is(Syntax.Did);
const isAtUri = Schema.is(Syntax.AtUri);

const configuredAccount = Effect.fnUntraced(function* (
  hostname: string,
  port: number,
  settings: Effect.Success<typeof RepositoryConfig>,
) {
  const repositorySettings = Option.all({
    database: settings.database,
    signingKey: settings.signingKey,
  });

  if (Option.isNone(repositorySettings))
    return yield* new PdsConfigError({
      message: "Set PDS_DB and PDS_SIGNING_KEY to enable a repository.",
    });
  const { database, signingKey } = repositorySettings.value;

  const oauthEnabled =
    Option.isSome(settings.oauthPort) ||
    Option.isSome(settings.handle) ||
    Option.isSome(settings.password);

  const privateDemo = yield* Config.Boolean("PDS_PRIVATE_DEMO").pipe(
    Config.withDefault(false),
  );

  if (
    hostname !== "127.0.0.1" &&
    hostname !== "::1" &&
    hostname !== "localhost" &&
    !(hostname === "0.0.0.0" && privateDemo && !oauthEnabled)
  )
    return yield* new PdsConfigError({
      message:
        "Use loopback for OAuth. Non-loopback token mode requires PDS_PRIVATE_DEMO on an isolated network.",
    });

  const key = yield* Effect.tryPromise({
    try: () => Secp256k1Keypair.import(Redacted.value(signingKey)),
    catch: () =>
      new PdsConfigError({
        message: "PDS_SIGNING_KEY must be a hex secp256k1 private key.",
      }),
  });

  const oauth = oauthEnabled
    ? yield* Effect.tryPromise({
        try: () => import("./pds/LocalOAuth.js"),
        catch: (cause) =>
          new PdsConfigError({
            message: "Could not load the local OAuth issuer.",
            cause,
          }),
      })
    : undefined;

  const did = oauth
    ? oauth.localIdentity(port).did
    : Option.getOrUndefined(settings.did);

  if (!isDid(did) || !isAtUri(`at://${did}`))
    return yield* new PdsConfigError({
      message:
        "PDS_DID must be an account DID that can form a repository AT URI.",
    });

  return { did, oauth, database, key };
});

const tokenSession = Effect.fnUntraced(function* (
  did: string,
  token: Option.Option<Redacted.Redacted>,
) {
  if (
    Option.isNone(token) ||
    !/^[a-fA-F0-9]{64}$/.test(Redacted.value(token.value))
  )
    return yield* new PdsConfigError({
      message: "PDS_WRITE_TOKEN must contain 32 random bytes in hex.",
    });

  return localSession(did, token.value);
});

const protocolRoutes = Effect.fn("Pds.protocolRoutes")(function* (
  hostname: string,
  port: number,
  clientOrigin: string,
) {
  const settings = yield* RepositoryConfig;

  if (
    Arr.every(Rec.values(settings), (value) =>
      Predicate.isTagged(value, "None"),
    )
  ) {
    return Layer.empty;
  }

  const { did, oauth, database, key } = yield* configuredAccount(
    hostname,
    port,
    settings,
  );

  const handle = settings.handle.pipe(Option.map(Text.toLowerCase));

  const account = Option.isSome(handle)
    ? { did, handle: handle.value }
    : { did };

  const repository = PdsRepository.layer(account).pipe(
    Layer.provide(
      SignedRepo.Signer.layerFromKeypair({ accountDid: did, keypair: key }),
    ),
    Layer.provide(SqliteClient.layer({ filename: database })),
  );

  yield* Effect.logInfo("Provisioned local PDS").pipe(
    Effect.annotateLogs({ did, signingKeyDid: key.did() }),
  );

  if (oauth) {
    const options = Option.all({
      issuerPort: settings.oauthPort,
      handle,
      password: settings.password,
    });

    if (
      Option.isNone(options) ||
      !isHandle(options.value.handle) ||
      Redacted.value(options.value.password).length < 8 ||
      options.value.issuerPort === port ||
      options.value.issuerPort === 0 ||
      port === 0 ||
      Option.isSome(settings.writeToken) ||
      (Option.isSome(settings.did) && settings.did.value !== did)
    )
      return yield* new PdsConfigError({
        message:
          "OAuth needs PDS_HANDLE, PDS_PASSWORD (8 or more characters), and a distinct PDS_OAUTH_PORT. The account DID is derived from PORT. Leave PDS_WRITE_TOKEN unset.",
      });

    const auth = yield* oauth.localOAuth({
      ...options.value,
      handle: options.value.handle,
      resourcePort: port,
      clientOrigin,
      signingKey: key.did(),
    });

    return Layer.merge(
      auth.routes,
      PdsRoutes.pipe(Layer.provide([repository, auth.verifier])),
    );
  }

  const session = yield* tokenSession(did, settings.writeToken);

  return PdsRoutes.pipe(Layer.provide([repository, session]));
});

const main = Effect.gen(function* () {
  const { hostname, port, instance, clientOrigin } = yield* PdsConfig;

  const Health = HttpRouter.add(
    "GET",
    "/health",
    HttpServerResponse.jsonUnsafe({ service: "pds", instance }),
  );

  const Protocol = yield* protocolRoutes(hostname, port, clientOrigin);

  const Cors = HttpRouter.cors({
    allowedOrigins: [clientOrigin],
    allowedMethods: ["GET", "POST"],
    allowedHeaders: [
      "authorization",
      "content-type",
      "dpop",
      "traceparent",
      "b3",
    ],
    exposedHeaders: ["dpop-nonce", "www-authenticate"],
  });

  return HttpRouter.serve(Layer.mergeAll(Health, Protocol, Cors)).pipe(
    Layer.provide(
      BunHttpServer.layer({
        hostname,
        port,
        websocket: { closeOnBackpressureLimit: true },
      }),
    ),
    Layer.provide([serverPostTelemetry("pds-" + instance), postTraceContext]),
  );
}).pipe(Layer.unwrap, Layer.launch);

BunRuntime.runMain(main);
