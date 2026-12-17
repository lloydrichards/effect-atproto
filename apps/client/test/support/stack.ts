import { Secp256k1Keypair } from "@atproto/crypto";
import { Array as Arr } from "effect";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const appDirectory = new URL("../../", import.meta.url).pathname;

const vite = new URL("./bin/vite.js", import.meta.resolve("vite/package.json"))
  .pathname;

const hostname = "127.0.0.1";
const origin = (port: number) => "http://" + hostname + ":" + port;

async function allocatePorts() {
  const bind = () =>
    Bun.serve({ hostname, port: 0, fetch: () => new Response() });

  const servers = [
    bind(),
    bind(),
    bind(),
    bind(),
    bind(),
    bind(),
    bind(),
    bind(),
  ] as const;

  const [a, b, relay, client, appview, issuerA, issuerB, callback] = servers;

  try {
    const portOf = (server: typeof a) => {
      if (server.port === undefined)
        throw new Error("Couldn’t allocate a test port.");

      return server.port;
    };

    return {
      a: portOf(a),
      b: portOf(b),
      relay: portOf(relay),
      client: portOf(client),
      appview: portOf(appview),
      issuerA: portOf(issuerA),
      issuerB: portOf(issuerB),
      callback: portOf(callback),
    };
  } finally {
    await Promise.all(Arr.map(servers, (server) => server.stop(true)));
  }
}

async function startPds(
  start: (
    command: Array<string>,
    vars: Record<string, string>,
    url: string,
  ) => Promise<void>,
  directory: string,
  label: "a" | "b",
  port: number,
  issuerPort: number,
  clientOrigin: string,
) {
  const did = `did:web:localhost%3A${port}`;
  const handle = label === "a" ? "alice.test" : "bob.test";
  const password = handle + "-test-password";
  const pds = `http://localhost:${port}`;
  const issuer = `http://localhost:${issuerPort}`;
  const key = await Secp256k1Keypair.create({ exportable: true });

  await start(
    ["bun", "run", "../pds/src/index.ts"],
    {
      PORT: String(port),
      CLIENT_ORIGIN: clientOrigin,
      PDS_DB: join(directory, "pds-" + label + ".sqlite"),
      PDS_INSTANCE: label,
      PDS_HANDLE: handle,
      PDS_OAUTH_PORT: String(issuerPort),
      PDS_SIGNING_KEY: Buffer.from(await key.export()).toString("hex"),
      PDS_PASSWORD: password,
    },
    origin(port) + "/health",
  );

  return {
    source: { did, origin: pds, signingKey: key.did() },
    handle,
    issuer,
    password,
  };
}

export async function startStack(preview = false) {
  const directory = await mkdtemp(join(tmpdir(), "effect-atproto-browser-"));
  const processes: Array<Bun.Subprocess> = [];

  const stop = async () => {
    for (const child of processes) {
      if (child.exitCode === null) child.kill();
    }

    await Promise.all(Arr.map(processes, (child) => child.exited));
    await rm(directory, { force: true, recursive: true });
  };

  const start = async (
    command: Array<string>,
    vars: Record<string, string>,
    url: string,
  ) => {
    const child = Bun.spawn(command, {
      cwd: appDirectory,
      env: { ...process.env, HOST: hostname, ...vars },
      stdout: "ignore",
      stderr: "inherit",
    });

    processes.push(child);

    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null)
        throw new Error("App exited before serving " + url);

      const response = await fetch(url, {
        signal: AbortSignal.timeout(500),
      }).catch(() => undefined);

      if (response?.ok) {
        await response.body?.cancel();

        return;
      }

      await response?.body?.cancel();
      await Bun.sleep(50);
    }

    throw new Error("App did not start at " + url);
  };

  try {
    const ports = await allocatePorts();

    const client = preview
      ? `http://localhost:${ports.client}`
      : origin(ports.client);

    const callback = preview ? origin(ports.callback) : client;

    const a = await startPds(
      start,
      directory,
      "a",
      ports.a,
      ports.issuerA,
      callback,
    );

    const b = await startPds(
      start,
      directory,
      "b",
      ports.b,
      ports.issuerB,
      callback,
    );

    const relay = origin(ports.relay);
    const appview = origin(ports.appview);

    await start(
      ["bun", "run", "../relay/src/index.ts"],
      {
        PORT: String(ports.relay),
        RELAY_DB: join(directory, "relay.sqlite"),
        RELAY_SOURCES: JSON.stringify([a.source, b.source]),
      },
      relay + "/health",
    );

    await start(
      ["bun", "run", "../appview/src/index.ts"],
      {
        PORT: String(ports.appview),
        CLIENT_ORIGIN: client,
        RELAY_ORIGIN: relay,
        APPVIEW_DB: join(directory, "appview.sqlite"),
      },
      appview + "/health",
    );

    await start(
      ["node", vite, "--port", String(ports.client), "--bypass-lock"],
      {
        VITE_APPVIEW_ORIGIN: appview,
        VITE_PDS_A_HANDLE: a.handle,
        VITE_PDS_B_HANDLE: b.handle,
        VITE_PDS_A_ORIGIN: a.source.origin,
        VITE_PDS_B_ORIGIN: b.source.origin,
        VITE_PREVIEW_CALLBACK: preview ? callback : "",
        VITE_PREVIEW_ISSUER_A: a.issuer,
        VITE_PREVIEW_ISSUER_B: b.issuer,
      },
      client,
    );

    return { a, b, appview, client, preview, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
