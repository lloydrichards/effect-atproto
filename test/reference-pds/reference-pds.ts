import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDS } from "@atproto/pds";
import { def, formatDidDoc, validateOperationLog } from "@did-plc/lib";
import { Effect, Option, Predicate, Schema, String as Str } from "effect";

const Account = Schema.Struct({
  did: Schema.String,
  handle: Schema.String,
});

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const listen = async (server: ReturnType<typeof createServer>) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && !Predicate.isString(address), "Expected a TCP listener");

  return address.port;
};

async function readOperation(request: IncomingMessage) {
  const chunks: Array<Uint8Array> = [];

  for await (const chunk of request) {
    assert.ok(Buffer.isBuffer(chunk));
    chunks.push(chunk);
  }

  const decoded = await Effect.runPromise(
    Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
      Buffer.concat(chunks).toString(),
    ),
  );

  return def.compatibleOpOrTombstone.parse(decoded);
}

export async function startReferencePds() {
  const directory = await mkdtemp(join(tmpdir(), "effect-reference-pds-"));
  const documents = new Map<string, ReturnType<typeof formatDidDoc>>();

  // Only PLC identity publication and document lookup use a fixture directory.
  const handlePlc = async (
    request: IncomingMessage,
    response: ServerResponse,
  ) => {
    const did = decodeURIComponent(Str.slice(request.url ?? "", 1));

    if (request.method === "POST") {
      const data = await validateOperationLog(did, [
        await readOperation(request),
      ]);

      assert.ok(data, "Expected an active DID document");
      documents.set(did, formatDidDoc(data));
      response.writeHead(200).end();

      return;
    }

    const document = documents.get(did);

    if (!document) {
      response.writeHead(404).end();

      return;
    }

    response.writeHead(200, { "content-type": "application/json" });
    response.end(await Effect.runPromise(encodeJson(document)));
  };

  const plc = createServer((request, response) => {
    handlePlc(request, response).catch(() => {
      response.writeHead(400).end("Invalid fixture PLC operation");
    });
  });

  const socket = createServer();
  let running = Option.none<PDS>();

  const close = async () => {
    try {
      if (Option.isSome(running)) await running.value.destroy();
    } finally {
      if (socket.listening) await socket[Symbol.asyncDispose]();

      if (plc.listening) await plc[Symbol.asyncDispose]();
      await rm(directory, { recursive: true, force: true });
    }
  };

  try {
    const plcPort = await listen(plc);
    const port = await listen(socket);
    // The PDS DID resolver requires a hostname even in loopback development mode.
    const plcUrl = `http://localhost:${plcPort}`;
    const origin = `http://localhost:${port}` as const;

    const pds = await PDS.fromEnv({
      port,
      hostname: "localhost",
      dataDirectory: directory,
      blobstoreDiskLocation: join(directory, "blobs"),
      didPlcUrl: plcUrl,
      serviceHandleDomains: [".test"],
      // Reference issuer HTTP loopback mode, with disposable storage.
      devMode: true,
      inviteRequired: false,
      jwtSecret: randomBytes(32).toString("hex"),
      adminPassword: randomBytes(24).toString("hex"),
      dpopSecret: randomBytes(32).toString("hex"),
      plcRotationKeyK256PrivateKeyHex: randomBytes(32).toString("hex"),
    });

    running = Option.some(pds);
    await pds.start({ socket });

    const createAccount = async (name: string) => {
      const password = randomBytes(24).toString("hex");

      const created = await fetch(
        `${origin}/xrpc/com.atproto.server.createAccount`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: await Effect.runPromise(
            encodeJson({
              email: `${name}@example.com`,
              handle: `${name}.test`,
              password,
            }),
          ),
        },
      );

      assert.ok(
        created.ok,
        `Fixture account setup returned HTTP ${created.status}`,
      );

      const account = await Effect.runPromise(
        Schema.decodeUnknownEffect(Account)(await created.json()),
      );

      return { account, password };
    };

    const { account, password } = await createAccount("alice");

    return {
      pds,
      createAccount,
      account,
      password,
      plcUrl,
      origin,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
