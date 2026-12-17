import assert from "node:assert/strict";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The lock test needs a synchronous barrier inside a SQLite transaction.
import { existsSync, mkdirSync, mkdtempSync, writeSync } from "node:fs";
import { SQLiteError } from "bun:sqlite";
import { Secp256k1Keypair } from "@atproto/crypto";
import { decode, encode } from "@atproto/lex-cbor";
import type { Repo } from "@atproto/repo";
import { Array as Arr, Effect, Schema } from "effect";
import { attempt, collection, did, record, rkey } from "./fixture.js";
import {
  decodeFrame,
  replayCommit,
  stagePost,
  verifyHead,
} from "./restart-replay.js";
import {
  openDatabase,
  readRestarted,
  saveEvent,
  saveHead,
  seed,
  StagedCommit,
  type SavedEvent,
} from "./restart-store.js";

const otherDid = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
const secondKey = "3jui7kd2z2y2f";
const thirdKey = "3jui7kd2z2y2g";
const WorkerRole = Schema.Literals(["hold-lock", "contend"]);
type WorkerRole = typeof WorkerRole.Type;
const busyMarker = 0;

function worker(
  path: string,
  role: WorkerRole,
  commit: StagedCommit,
  input: string,
) {
  using db = openDatabase(path);
  const persist = db.transaction(() => {
    saveHead(db, commit);
    const seq = saveEvent(db, commit);
    if (role === "hold-lock") {
      // One byte is enough for this fixture's sequences. Block until the parent releases or kills us.
      assert(seq > 0 && seq < 256);
      writeSync(1, Uint8Array.of(seq));
      const barrier = new Int32Array(new SharedArrayBuffer(4));
      const deadline = performance.now() + 10_000;
      while (!existsSync(`${input}.release`)) {
        assert(
          performance.now() < deadline,
          "the parent released the transaction",
        );
        Atomics.wait(barrier, 0, 0, 5);
      }
    }
  });

  if (role === "hold-lock") {
    persist.immediate();
    return;
  }

  db.exec("PRAGMA busy_timeout = 0");
  assert.throws(
    () => persist.immediate(),
    (error) => error instanceof SQLiteError && error.code === "SQLITE_BUSY",
    "the other writer must already hold the SQLite write lock",
  );
  writeSync(1, Uint8Array.of(busyMarker));
  db.exec("PRAGMA busy_timeout = 5000");
  persist.immediate();
}

function launch(path: string, role: WorkerRole, input: string) {
  return Bun.spawn([process.execPath, import.meta.path, role, path, input], {
    stdout: "pipe",
    stderr: "inherit",
    timeout: 15_000,
  });
}

// oxlint-disable-next-line effecttsgo/async-function -- Read a one-byte checkpoint from the native child-process pipe.
async function expectMarker(child: ReturnType<typeof launch>, marker: number) {
  const reader = child.stdout.getReader();
  try {
    const message = await reader.read();
    assert.equal(
      message.value?.[0],
      marker,
      "writer reached the expected checkpoint",
    );
  } finally {
    reader.releaseLock();
  }
}

// oxlint-disable-next-line effecttsgo/async-function -- Coordinate two native processes while one holds a SQLite transaction.
async function runPair(
  path: string,
  holderInput: string,
  contenderInput: string,
  expectedSeq: number,
  outcome: "kill" | "commit",
) {
  const before = readRestarted(path, 0);
  const holder = launch(path, "hold-lock", holderInput);
  let contender: ReturnType<typeof launch> | undefined;
  try {
    await expectMarker(holder, expectedSeq);
    contender = launch(path, "contend", contenderInput);
    await expectMarker(contender, busyMarker);
    assert.deepEqual(
      readRestarted(path, 0),
      before,
      "a reader sees only committed heads and events",
    );

    if (outcome === "kill") {
      holder.kill("SIGKILL");
    } else {
      await Bun.write(`${holderInput}.release`, "commit\n");
    }
    const [holderExit, contenderExit] = await Promise.all([
      holder.exited,
      contender.exited,
    ]);
    assert.equal(contenderExit, 0, "the waiting writer committed");
    if (outcome === "kill") {
      assert.equal(
        holder.signalCode,
        "SIGKILL",
        "the lock holder died with the transaction open",
      );
    } else {
      assert.equal(holderExit, 0, "the original lock holder committed");
    }
  } finally {
    for (const child of [holder, contender]) {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }
    await Promise.all([holder.exited, contender?.exited]);
  }
}

type Consumer = {
  readonly repos: Map<string, Repo>;
  last: SavedEvent | undefined;
};
const consumer = (): Consumer => ({ repos: new Map(), last: undefined });

const replayFromCheckpoint = Effect.fnUntraced(function* (
  state: Consumer,
  path: string,
  keys: ReadonlyMap<string, string>,
) {
  const { heads, events } = readRestarted(path, state.last?.seq ?? 0);
  if (state.last)
    assert.deepEqual(
      events[0],
      state.last,
      "resume includes the last delivered event",
    );
  for (const row of state.last ? Arr.drop(events, 1) : events) {
    assert(
      row.seq > (state.last?.seq ?? 0),
      "stream sequence increases across both accounts",
    );
    const body = decodeFrame(row);
    const key = keys.get(body.repo);
    assert(key, "known account signing key");
    const repo = yield* replayCommit(
      row,
      body,
      state.repos.get(body.repo) ?? null,
      key,
    );
    state.repos.set(body.repo, repo);
    state.last = row;
  }
  assert.equal(heads.length, keys.size);
  assert.equal(state.repos.size, heads.length);
  for (const head of heads) {
    const key = keys.get(head.did);
    const replayed = state.repos.get(head.did);
    assert(key && replayed);
    const saved = yield* verifyHead(head, key);
    assert(
      saved.cid.equals(replayed.cid),
      `stream replay reaches the saved head for ${head.did}`,
    );
    assert.equal(saved.commit.rev, replayed.commit.rev);
  }
  return state.last?.seq;
});

function verifyOrder(path: string, expected: ReadonlyArray<StagedCommit>) {
  const { events } = readRestarted(path, 0);
  assert.equal(
    new Set(Arr.map(events, (row) => row.seq)).size,
    expected.length,
  );
  assert.deepEqual(
    Arr.map(events, (row) => [row.seq, decodeFrame(row).repo, row.commitCid]),
    Arr.map(expected, (commit, index) => [
      index + 1,
      commit.did,
      commit.commitCid,
    ]),
  );
  return Arr.map(
    events,
    (row) => [row.seq, decodeFrame(row).repo === did ? "A" : "B"] as const,
  );
}

const concurrentProbe = Effect.gen(function* () {
  mkdirSync(new URL("dist/", import.meta.url), { recursive: true });
  const directory = mkdtempSync(`${import.meta.dir}/dist/concurrent-`);
  const path = `${directory}/pds.sqlite`;
  const keyA = yield* attempt("Generate signing key A", () =>
    Secp256k1Keypair.create(),
  );
  const keyB = yield* attempt("Generate signing key B", () =>
    Secp256k1Keypair.create(),
  );
  const keys = new Map([
    [did, keyA.did()],
    [otherDid, keyB.did()],
  ]);
  const a1 = yield* stagePost(did, keyA, null, { collection, rkey, record });
  const b1 = yield* stagePost(otherDid, keyB, null, {
    collection,
    rkey,
    record,
  });
  const a2 = yield* stagePost(did, keyA, a1.repo, {
    collection,
    rkey: secondKey,
    record: { ...record, text: "Account A's second post" },
  });
  const b2 = yield* stagePost(otherDid, keyB, b1.repo, {
    collection,
    rkey: secondKey,
    record: { ...record, text: "Account B's second post" },
  });
  const b3 = yield* stagePost(otherDid, keyB, b2.repo, {
    collection,
    rkey: thirdKey,
    record: { ...record, text: "Account B's third post" },
  });
  const inputs = [a2.staged, b2.staged, b3.staged] as const;
  const files = yield* Effect.forEach(inputs, (staged, i) => {
    const file = `${directory}/write-${i}.cbor`;
    return attempt("Stage writer input", () =>
      Bun.write(file, encode(staged)),
    ).pipe(Effect.as(file));
  });
  const [aRetry, bAfterCrash, bWithRetry] = files;
  assert(aRetry && bAfterCrash && bWithRetry);
  seed(path, [a1.staged, b1.staged]);

  const resumed = consumer();
  assert.equal(yield* replayFromCheckpoint(resumed, path, keys), 2);

  yield* attempt("Kill the lock holder while the other account waits", () =>
    runPair(path, aRetry, bAfterCrash, 3, "kill"),
  );
  const afterCrash = verifyOrder(path, [a1.staged, b1.staged, b2.staged]);
  assert.equal(yield* replayFromCheckpoint(resumed, path, keys), 3);
  yield* Effect.log("After killing A before commit, B continued", {
    stream: afterCrash,
  });

  yield* attempt("Retry A while another write from B waits", () =>
    runPair(path, aRetry, bWithRetry, 4, "commit"),
  );
  const finalOrder = verifyOrder(path, [
    a1.staged,
    b1.staged,
    b2.staged,
    a2.staged,
    b3.staged,
  ]);
  assert.equal(yield* replayFromCheckpoint(resumed, path, keys), 5);
  assert.equal(yield* replayFromCheckpoint(consumer(), path, keys), 5);
  yield* Effect.log("Both heads match after cursor resume and full replay", {
    stream: finalOrder,
    database: path,
  });
});

const [, , role, path, input] = Bun.argv;
if (role === undefined) {
  await Effect.runPromise(concurrentProbe);
} else {
  assert(
    Schema.is(WorkerRole)(role) && path && input,
    "internal worker arguments",
  );
  const commit = decode(await Bun.file(input).bytes());
  assert(Schema.is(StagedCommit)(commit), "staged writer input");
  worker(path, role, commit, input);
}
