import * as Alchemy from "alchemy";
import * as Command from "alchemy/Command";
import { Hex } from "effect/encoding";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { Secp256k1Keypair } from "@atproto/crypto";
import {
  Config,
  ConfigProvider,
  Effect,
  Redacted,
  Result,
  Schema,
} from "effect";

const hostname = "127.0.0.1";

const account = Effect.fnUntraced(function* (
  side: "A" | "B",
  handle: string,
  port: number,
  issuerPort: number,
) {
  const signingKey = yield* Config.Redacted(`PDS_${side}_SIGNING_KEY`);
  const password = yield* Config.Redacted(`PDS_${side}_PASSWORD`);

  const bytes = Hex.decode(Redacted.value(signingKey));

  if (
    Result.isFailure(bytes) ||
    !secp256k1.utils.isValidSecretKey(bytes.success)
  )
    return yield* Effect.fail(
      new Config.ConfigError(
        new ConfigProvider.SourceError({
          message: `Could not import PDS_${side}_SIGNING_KEY`,
        }),
      ),
    );

  const key = new Secp256k1Keypair(bytes.success, false);

  return {
    handle,
    source: {
      origin: `http://localhost:${port}`,
      did: `did:web:localhost%3A${port}`,
      signingKey: key.did(),
    },
    env: {
      PDS_HANDLE: handle,
      PDS_PASSWORD: password,
      PDS_SIGNING_KEY: signingKey,
      PDS_OAUTH_PORT: String(issuerPort),
    },
  };
});

const demoSettings = Effect.gen(function* () {
  const base = yield* Config.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65529 })),
    "STACK_PORT",
  ).pipe(Config.withDefault(13000));

  const postTrace = yield* Config.String("POST_TRACE_ENABLED").pipe(
    Config.withDefault(""),
  );

  const otlpOrigin = yield* Config.String("POST_TRACE_OTLP_ORIGIN").pipe(
    Config.withDefault("http://127.0.0.1:4318"),
  );

  const tempoOrigin = yield* Config.String("POST_TRACE_TEMPO_ORIGIN").pipe(
    Config.withDefault("http://127.0.0.1:3200"),
  );

  const telemetryEnv =
    postTrace === "1"
      ? {
          OTEL_TRACES_EXPORTER: "otlp",
          OTEL_EXPORTER_OTLP_ENDPOINT: otlpOrigin,
          OTEL_BSP_SCHEDULE_DELAY: "300",
          POST_TRACE_CONTEXT_DB: `.alchemy/demo-${base}-trace-context.sqlite`,
        }
      : {};

  const client = `http://${hostname}:${base}`;
  const relay = `http://${hostname}:${base + 3}`;
  const appview = `http://${hostname}:${base + 4}`;
  const db = (name: string) => `.alchemy/demo-${base}-${name}.sqlite`;

  const serverEnv = {
    ...telemetryEnv,
    HOST: hostname,
    CLIENT_ORIGIN: client,
  };

  return {
    base,
    client,
    relay,
    appview,
    db,
    serverEnv,
    telemetryEnv,
    clientEnv: {
      POST_TRACE_ENABLED: postTrace,
      POST_TRACE_OTLP_ORIGIN: otlpOrigin,
      POST_TRACE_TEMPO_ORIGIN: tempoOrigin,
      VITE_APPVIEW_ORIGIN: appview,
      VITE_PREVIEW_ISSUER_A: `http://localhost:${base + 5}`,
      VITE_PREVIEW_ISSUER_B: `http://localhost:${base + 6}`,
    },
  };
});

export default Alchemy.Stack(
  "EffectAtprotoDemo",
  { providers: Command.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const {
      base,
      client,
      relay,
      appview,
      db,
      serverEnv,
      telemetryEnv,
      clientEnv,
    } = yield* demoSettings;

    const a = yield* account("A", "alice.test", base + 1, base + 5);
    const b = yield* account("B", "bob.test", base + 2, base + 6);

    yield* Command.Dev("Atproto", {
      command: "bun run dev",
      cwd: "packages/atproto",
    });

    yield* Command.Dev("PdsA", {
      command: "bun --watch run apps/pds/src/index.ts",
      port: base + 1,
      env: { ...serverEnv, ...a.env, PDS_INSTANCE: "a", PDS_DB: db("pds-a") },
    });

    yield* Command.Dev("PdsB", {
      command: "bun --watch run apps/pds/src/index.ts",
      port: base + 2,
      env: { ...serverEnv, ...b.env, PDS_INSTANCE: "b", PDS_DB: db("pds-b") },
    });

    const sources = yield* Schema.encodeEffect(
      Schema.fromJsonString(Schema.Unknown),
    )([a.source, b.source]).pipe(Effect.orDie);

    yield* Command.Dev("Relay", {
      command: "bun --watch run apps/relay/src/index.ts",
      port: base + 3,
      env: {
        ...telemetryEnv,
        HOST: hostname,
        RELAY_DB: db("relay"),
        RELAY_SOURCES: sources,
      },
    });

    yield* Command.Dev("AppView", {
      command: "bun --watch run apps/appview/src/index.ts",
      port: base + 4,
      env: {
        ...serverEnv,
        APPVIEW_DB: db("appview"),
        RELAY_ORIGIN: relay,
      },
    });

    yield* Command.Dev("Client", {
      command: `bun run vite --port ${base}`,
      cwd: "apps/client",
      port: base,
      env: {
        ...clientEnv,
        VITE_PDS_A_HANDLE: a.handle,
        VITE_PDS_A_ORIGIN: a.source.origin,
        VITE_PDS_B_HANDLE: b.handle,
        VITE_PDS_B_ORIGIN: b.source.origin,
      },
    });

    return {
      client,
      pdsA: a.source.origin,
      pdsB: b.source.origin,
      relay,
      appview,
    };
  }),
);
