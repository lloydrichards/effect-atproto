// Official Lex client and CAR verifier against a fresh, loopback Effect PDS.
import { Array as Arr, Config, DateTime, Effect } from "effect";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Secp256k1Keypair } from "@atproto/crypto";
import { Client } from "@atproto/lex";
import { verifyRepoCar } from "@atproto/repo";

const host = "127.0.0.1";
const repo = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const collection = "app.bsky.feed.post";
const key = await Secp256k1Keypair.create({ exportable: true });
const token = randomBytes(32).toString("hex");
const socket = createServer().listen(0, host);

await once(socket, "listening");

const { port } = socket.address();
const released = once(socket, "close");

socket.close();

await released;

const origin = `http://${host}:${port}`;
const directory = await mkdtemp(join(tmpdir(), "effect-lex-"));

const pds = spawn("bun", ["--no-env-file", "run", "src/index.ts"], {
  cwd: new URL("../../apps/pds/", import.meta.url),
  env: {
    PATH: await Effect.runPromise(Config.String("PATH")),
    HOST: host,
    PORT: String(port),
    PDS_DID: repo,
    PDS_SIGNING_KEY: Buffer.from(await key.export()).toString("hex"),
    PDS_WRITE_TOKEN: token,
    PDS_DB: join(directory, "pds.sqlite"),
  },
  stdio: ["ignore", "ignore", "inherit"],
});

const closed = once(pds, "close");

const failure = (error) => ({
  name: "XrpcResponseError",
  status: 400,
  error,
});

try {
  const signal = AbortSignal.timeout(20000);

  for (;;) {
    signal.throwIfAborted();
    assert.equal(pds.exitCode, null, "Effect PDS exited during startup");

    const health = await fetch(origin + "/health", { signal }).catch(
      () => null,
    );

    if (health?.ok) break;
    await delay(100);
  }

  const client = new Client(origin);
  // This write-token fixture has no OAuth handle route. See the SDK's
  // com.atproto identity, repo and sync Lexicons for the public queries.

  for (const query of [
    "identity.resolveHandle?handle=alice.test",
    "repo.describeRepo?repo=" + repo,
    "sync.getLatestCommit?did=" + repo,
    "sync.listRepos?limit=1",
    "sync.getBlob?did=" +
      repo +
      "&cid=bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe",
  ]) {
    const response = await fetch(origin + "/xrpc/com.atproto." + query, {
      signal,
    });

    assert.equal(response.status, 404, query);
    assert.equal(await response.text(), "", query);
  }

  const status = origin + "/xrpc/com.atproto.sync.getRepoStatus?did=";
  const hosted = await fetch(status + repo, { signal });
  assert.equal(hosted.status, 200);
  assert.deepEqual(await hosted.json(), { did: repo, active: true });

  const absent = await fetch(status + "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", {
    signal,
  });

  assert.equal(absent.status, 404);
  assert.equal((await absent.json()).error, "RepoNotFound");

  const read = { repo, signal };
  const write = { ...read, headers: { authorization: `Bearer ${token}` } };
  const rkey = "3lt72uct3d22a";
  const second = "3lt72uct3d22b";

  const post = {
    $type: collection,
    text: "Official client",
    createdAt: DateTime.formatIso(await Effect.runPromise(DateTime.now)),
  };

  // The local text-only writer must reject extensions without silently dropping them.

  await assert.rejects(
    client.createRecord({ ...post, future: true }, rkey, write),
    failure("InvalidRequest"),
  );
  const created = (await client.createRecord(post, rkey, write)).body;
  const found = (await client.getRecord(collection, rkey, read)).body;
  assert.deepEqual(found.value, post);
  assert.equal(found.cid, created.cid);

  const response = await fetch(
    origin + "/xrpc/com.atproto.sync.getRepo?did=" + repo,
    { signal },
  );

  assert.equal(response.status, 200);
  const snapshot = await verifyRepoCar(await response.bytes(), repo, key.did());
  assert.equal(snapshot.commit.cid.toString(), created.commit.cid);
  assert.equal(snapshot.commit.rev, created.commit.rev);
  assert.equal(snapshot.creates.length, 1);
  const [entry] = snapshot.creates;
  assert.equal(entry.collection, collection);
  assert.equal(entry.rkey, rkey);
  assert.equal(entry.cid.toString(), created.cid);

  const newer = (
    await client.createRecord({ ...post, text: "Second" }, second, write)
  ).body;

  const page = { ...read, limit: 1 };
  const first = (await client.listRecords(collection, page)).body;
  assert.ok(first.cursor);

  const last = (
    await client.listRecords(collection, { ...page, cursor: first.cursor })
  ).body;

  assert.deepEqual(
    Arr.map([first, last], ({ records }) => Arr.map(records, ({ uri }) => uri)),
    [[newer.uri], [created.uri]],
  );

  const edit = { ...post, text: "Edited" };
  const swap = { ...write, swapRecord: created.cid };
  const updated = (await client.putRecord(edit, rkey, swap)).body;
  await assert.rejects(
    client.putRecord(post, rkey, swap),
    failure("InvalidSwap"),
  );
  assert.deepEqual(
    (await client.getRecord(collection, rkey, read)).body.value,
    edit,
  );
  await client.deleteRecord(collection, rkey, {
    ...write,
    swapRecord: updated.cid,
  });
  await assert.rejects(
    client.getRecord(collection, rkey, read),
    failure("RecordNotFound"),
  );
  process.stdout.write(
    "Official Lex client → Effect PDS passed CRUD, pagination, extension policy, stale write and signed snapshot checks.\n",
  );
} finally {
  pds.kill();
  await closed;
  await rm(directory, { recursive: true, force: true });
}
