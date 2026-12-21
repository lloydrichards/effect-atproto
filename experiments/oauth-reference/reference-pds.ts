/* oxlint-disable effecttsgo/node-builtin-import, effecttsgo/async-function, effecttsgo/new-promise, effecttsgo/global-fetch, effecttsgo/global-json, effecttsgo/schema-sync -- The loopback fixture uses Node's HTTP server and the reference PDS's native startup, shutdown, and request interfaces. */
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDS } from "@atproto/pds";
import { OAuthError } from "@atproto/oauth-provider/errors";
import { OAuthVerifier } from "@atproto/oauth-provider/verifier";
import { def, formatDidDoc, validateOperationLog } from "@did-plc/lib";
import { Context, Data, Effect, Schema, String as Str } from "effect";

export const AccountIdentity = Schema.Struct({ did: Schema.String });
export const Account = Schema.Struct({
  ...AccountIdentity.fields,
  handle: Schema.String,
});

class CurrentAccount extends Context.Service<CurrentAccount, { did: string }>()(
  "oauth-reference/CurrentAccount",
) {}

class VerifierFailure extends Data.TaggedError("VerifierFailure") {}

function requireAccount<A, E>(
  verifier: OAuthVerifier,
  audience: string,
  method: string,
  url: URL,
  headers: IncomingMessage["headers"],
  handler: Effect.Effect<A, E, CurrentAccount>,
) {
  return Effect.gen(function* () {
    const token = yield* Effect.tryPromise({
      try: () =>
        verifier.authenticateRequest(method, url, headers, {
          audience: [audience],
          scope: ["atproto"],
        }),
      catch: (error) =>
        error instanceof OAuthError ? error : new VerifierFailure(),
    });
    return yield* Effect.provideService(handler, CurrentAccount, {
      did: token.sub,
    });
  });
}

const listen = async (server: ReturnType<typeof createServer>) => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP listener");
  }
  return address.port;
};

async function readOperation(request: IncomingMessage) {
  const chunks: Array<Buffer> = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const decoded = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown))(
    Buffer.concat(chunks).toString(),
  );
  return def.compatibleOpOrTombstone.parse(decoded);
}

export async function startReferencePds() {
  const directory = await mkdtemp(join(tmpdir(), "effect-oauth-reference-"));
  const documents = new Map<string, ReturnType<typeof formatDidDoc>>();
  // Only PLC identity publication and document lookup use a fixture directory.
  const plc = createServer(async (request, response) => {
    try {
      const did = decodeURIComponent(Str.slice(request.url ?? "", 1));
      if (request.method === "POST") {
        const data = await validateOperationLog(did, [
          await readOperation(request),
        ]);
        if (!data) throw new Error("Expected an active DID document");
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
      response.end(JSON.stringify(document));
    } catch {
      response.writeHead(400).end("Invalid fixture PLC operation");
    }
  });
  const socket = createServer();
  let pds: PDS | undefined;
  const close = async () => {
    try {
      await pds?.destroy();
    } finally {
      if (socket.listening)
        await new Promise<void>((resolve) => socket.close(() => resolve()));
      if (plc.listening)
        await new Promise<void>((resolve) => plc.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  };
  try {
    const plcPort = await listen(plc);
    const port = await listen(socket);
    // The PDS DID resolver requires a hostname even in loopback development mode.
    const plcUrl = `http://localhost:${plcPort}`;
    const origin = `http://localhost:${port}` as const;
    pds = await PDS.fromEnv({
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
    const provider = pds.ctx.oauthProvider;
    if (!(provider instanceof OAuthVerifier))
      throw new Error("Expected the reference PDS OAuth verifier");
    const audience = pds.ctx.cfg.service.did;
    pds.app.get("/probe/current-account", (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      const nonce = provider.nextDpopNonce();
      if (nonce) response.setHeader("DPoP-Nonce", nonce);
      const handler = Effect.gen(function* () {
        const { did } = yield* CurrentAccount;
        return { did };
      });
      const authenticated = requireAccount(
        provider,
        audience,
        request.method,
        new URL(request.originalUrl, origin),
        request.headers,
        handler,
      );
      void Effect.runPromise(
        Effect.match(authenticated, {
          onSuccess: (account) => response.json(account),
          onFailure: (error) => {
            if (error instanceof OAuthError) {
              for (const [name, value] of error.getResponseHeaders())
                response.setHeader(name, value);
              return response.status(error.status).json({ error: error.error });
            }
            return response.status(500).end();
          },
        }),
      );
    });
    pds.app.get("/probe/callback", (_request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.send("Login returned to the experiment.");
    });
    await pds.start({ socket });
    const createAccount = async (name: string) => {
      const password = randomBytes(24).toString("hex");
      const created = await fetch(
        `${origin}/xrpc/com.atproto.server.createAccount`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: `${name}@example.com`,
            handle: `${name}.test`,
            password,
          }),
        },
      );
      if (!created.ok)
        throw new Error(
          `Fixture account setup returned HTTP ${created.status}`,
        );
      const account = Schema.decodeUnknownSync(Account)(await created.json());
      return { account, password };
    };
    const { account, password } = await createAccount("alice");
    return {
      pds,
      provider,
      createAccount,
      account,
      password,
      plcUrl,
      origin,
      directory,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
