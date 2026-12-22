import { Secp256k1Keypair } from "@atproto/crypto";
import { Effect, Schedule, Schema, type Scope } from "effect";
import { fixture, FixtureFailure, release } from "./fixture";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const appDirectory = new URL("../../", import.meta.url).pathname;

const vite = new URL("./bin/vite.js", import.meta.resolve("vite/package.json"))
  .pathname;

const hostname = "127.0.0.1";
const origin = (port: number) => "http://" + hostname + ":" + port;

const temporaryDirectory = (prefix: string) =>
  Effect.acquireRelease(
    fixture(() => mkdtemp(join(tmpdir(), prefix))),
    (directory) =>
      release(() => rm(directory, { recursive: true, force: true })),
  );

const port = Effect.acquireRelease(
  Effect.sync(() =>
    Bun.serve({ hostname, port: 0, fetch: () => new Response() }),
  ),
  (server) => release(() => server.stop(true)),
).pipe(Effect.flatMap((server) => Effect.fromNullishOr(server.port)));

// Reserve all eight ports together so the OS cannot return a duplicate.
const allocatePorts = Effect.scoped(
  Effect.all({
    a: port,
    b: port,
    relay: port,
    client: port,
    appview: port,
    issuerA: port,
    issuerB: port,
    callback: port,
  }),
);

const startPds = Effect.fnUntraced(function* (
  start: (
    command: Array<string>,
    vars: Record<string, string>,
    url: string,
  ) => Effect.Effect<void, FixtureFailure, Scope.Scope>,
  directory: string,
  label: "a" | "b",
  listenPort: number,
  issuerPort: number,
  clientOrigin: string,
) {
  const did = `did:web:localhost%3A${listenPort}`;
  const handle = label === "a" ? "alice.test" : "bob.test";
  const password = handle + "-test-password";
  const pds = `http://localhost:${listenPort}`;
  const issuer = `http://localhost:${issuerPort}`;

  const key = yield* fixture(() =>
    Secp256k1Keypair.create({ exportable: true }),
  );

  const signingKey = yield* Schema.encodeEffect(Schema.Uint8ArrayFromHex)(
    yield* fixture(() => key.export()),
  );

  yield* start(
    ["bun", "run", "../pds/src/index.ts"],
    {
      PORT: String(listenPort),
      CLIENT_ORIGIN: clientOrigin,
      PDS_DB: join(directory, "pds-" + label + ".sqlite"),
      PDS_INSTANCE: label,
      PDS_HANDLE: handle,
      PDS_OAUTH_PORT: String(issuerPort),
      PDS_SIGNING_KEY: signingKey,
      PDS_PASSWORD: password,
    },
    origin(listenPort) + "/health",
  );

  return {
    source: { did, origin: pds, signingKey: key.did() },
    handle,
    issuer,
    password,
  };
});

const stop = Effect.fnUntraced(function* (child: Bun.Subprocess) {
  if (child.exitCode === null) child.kill();
  yield* fixture(() => child.exited).pipe(Effect.orDie);
});

const spawn = (start: () => Bun.Subprocess) =>
  Effect.acquireRelease(Effect.sync(start), stop);

/** Terminate TLS locally for either the Vite preview or a running Compose viewer. */
export const startHttpsPreview = Effect.fnUntraced(function* (
  listenPort: number,
) {
  const upstream = origin(listenPort);
  const directory = yield* temporaryDirectory("effect-atproto-tls-");

  const key = join(directory, "preview-key.pem");
  const cert = join(directory, "preview-cert.pem");

  const openssl = yield* spawn(() =>
    Bun.spawn(
      [
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-subj",
        "/CN=localhost",
        "-days",
        "1",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stderr: "ignore" },
    ),
  );

  if ((yield* fixture(() => openssl.exited)) !== 0)
    return yield* new FixtureFailure({
      message: "Could not create the HTTPS preview fixture.",
    });

  return yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname,
        port: 0,
        tls: { key: Bun.file(key), cert: Bun.file(cert) },
        fetch(incoming) {
          const url = new URL(incoming.url);
          const headers = new Headers(incoming.headers);
          headers.delete("host");

          return fetch(upstream + url.pathname + url.search, {
            body: incoming.body,
            headers,
            method: incoming.method,
            redirect: "manual",
          });
        },
      }),
    ),
    (server) => release(() => server.stop(true)),
  );
});

export const buildViewer = Effect.gen(function* () {
  const directory = yield* temporaryDirectory("effect-viewer-");

  const build = yield* spawn(() =>
    Bun.spawn(["node", vite, "build", "--outDir", directory, "--emptyOutDir"], {
      cwd: appDirectory,
      env: { ...Bun.env, VITE_READ_ONLY: "1" },
      stdout: "ignore",
      stderr: "inherit",
    }),
  );

  if ((yield* fixture(() => build.exited)) !== 0)
    return yield* new FixtureFailure({ message: "Viewer build failed." });

  return { directory };
});

export const startStack = Effect.fnUntraced(function* (
  mode: "direct" | "forwarded" | "https",
  telemetry?: { readonly otlp: string; readonly tempo: string },
) {
  const directory = yield* temporaryDirectory("effect-atproto-browser-");
  const preview = mode !== "direct";

  const start = Effect.fnUntraced(function* (
    command: Array<string>,
    vars: Record<string, string>,
    url: string,
  ) {
    const child = yield* spawn(() =>
      Bun.spawn(command, {
        cwd: appDirectory,
        env: {
          ...Bun.env,
          HOST: hostname,
          OTEL_TRACES_EXPORTER: telemetry ? "otlp" : "none",
          OTEL_EXPORTER_OTLP_ENDPOINT: telemetry?.otlp,
          OTEL_BSP_SCHEDULE_DELAY: telemetry ? "300" : undefined,
          POST_TRACE_CONTEXT_DB: telemetry
            ? join(directory, "trace-context.sqlite")
            : undefined,
          ...vars,
        },
        stdout: "ignore",
        stderr: "inherit",
      }),
    );

    const ready = yield* Effect.gen(function* () {
      if (child.exitCode !== null)
        return yield* new FixtureFailure({
          message: "App exited before serving " + url,
        });

      const response = yield* fixture(() =>
        fetch(url, { signal: AbortSignal.timeout(500) }),
      ).pipe(Effect.orElseSucceed(() => null));

      const body = response?.body;

      if (body) yield* fixture(() => body.cancel());

      return response?.ok === true;
    }).pipe(
      Effect.repeat({
        until: (ok) => ok,
        times: 99,
        schedule: Schedule.spaced("50 millis"),
      }),
    );

    if (ready) return;

    return yield* new FixtureFailure({
      message: "App did not start at " + url,
    });
  });

  const ports = yield* allocatePorts;
  const viteOrigin = origin(ports.client);
  let client = preview ? `http://localhost:${ports.client}` : viteOrigin;

  if (mode === "https") {
    const forwarder = yield* startHttpsPreview(ports.client);

    client = `https://localhost:${forwarder.port}`;
  }

  const callback = preview ? origin(ports.callback) : client;

  const { a, b } = yield* Effect.all(
    {
      a: startPds(start, directory, "a", ports.a, ports.issuerA, callback),
      b: startPds(start, directory, "b", ports.b, ports.issuerB, callback),
    },
    { concurrency: "unbounded" },
  );

  const relay = origin(ports.relay);
  const appview = origin(ports.appview);

  yield* start(
    ["bun", "run", "../relay/src/index.ts"],
    {
      PORT: String(ports.relay),
      RELAY_DB: join(directory, "relay.sqlite"),
      RELAY_SOURCES: yield* Schema.encodeEffect(
        Schema.fromJsonString(Schema.Json),
      )([a.source, b.source]),
    },
    relay + "/health",
  );

  yield* start(
    ["bun", "run", "../appview/src/index.ts"],
    {
      PORT: String(ports.appview),
      CLIENT_ORIGIN: client,
      RELAY_ORIGIN: relay,
      APPVIEW_DB: join(directory, "appview.sqlite"),
    },
    appview + "/health",
  );

  yield* start(
    ["node", vite, "--port", String(ports.client), "--bypass-lock"],
    {
      POST_TRACE_ENABLED: telemetry ? "1" : "",
      POST_TRACE_OTLP_ORIGIN: telemetry?.otlp ?? "",
      POST_TRACE_TEMPO_ORIGIN: telemetry?.tempo ?? "",
      VITE_APPVIEW_ORIGIN: appview,
      VITE_PDS_A_HANDLE: a.handle,
      VITE_PDS_B_HANDLE: b.handle,
      VITE_PDS_A_ORIGIN: a.source.origin,
      VITE_PDS_B_ORIGIN: b.source.origin,
      VITE_PREVIEW_CALLBACK: preview ? callback : "",
      VITE_PREVIEW_ISSUER_A: a.issuer,
      VITE_PREVIEW_ISSUER_B: b.issuer,
    },
    viteOrigin,
  );

  return { a, b, appview, client, preview };
});
