import assert from "node:assert/strict";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The crash barrier writes synchronously while SQLite holds the transaction.
import { mkdirSync, mkdtempSync, writeSync } from "node:fs";
import { decode, encode } from "@atproto/lex-cbor";
import { Secp256k1Keypair } from "@atproto/crypto";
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
} from "./restart-store.js";

const secondKey = "3jui7kd2z2y2f";
const secondRecord = {
  ...record,
  text: "A second post, interrupted at the sync event.",
};
const Mode = Schema.Literals([
  "split-before-event",
  "atomic-before-event",
  "atomic-after-commit",
  "finish",
]);
type Mode = typeof Mode.Type;

const prepare = Effect.fnUntraced(function* () {
  const key = yield* attempt("Generate fixture signing key", () =>
    Secp256k1Keypair.create(),
  );
  const first = yield* stagePost(did, key, null, { collection, rkey, record });
  const second = yield* stagePost(did, key, first.repo, {
    collection,
    rkey: secondKey,
    record: secondRecord,
  });
  return {
    baseline: first.staged,
    candidate: second.staged,
    signingKey: key.did(),
  };
});

function pauseForKill(point: number): never {
  writeSync(1, Uint8Array.of(point));
  // Hold the SQLite connection and transaction open until the parent kills us.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 12_000);
  throw new Error("The parent did not kill the paused writer");
}

function runWrite(path: string, mode: Mode, commit: StagedCommit) {
  using db = openDatabase(path);
  if (mode === "split-before-event") {
    saveHead(db, commit);
    pauseForKill(1);
  }
  db.transaction(() => {
    saveHead(db, commit);
    if (mode === "atomic-before-event") pauseForKill(1);
    saveEvent(db, commit);
  })();
  if (mode === "atomic-after-commit") pauseForKill(2);
}

// oxlint-disable-next-line effecttsgo/async-function -- Await the native child process and always reap it.
async function runChild(path: string, mode: Mode, commit: StagedCommit) {
  const child = Bun.spawn([process.execPath, import.meta.path, mode, path], {
    stdin: encode(commit),
    stdout: "pipe",
    stderr: "inherit",
    timeout: 15_000,
  });
  try {
    if (mode !== "finish") {
      const reader = child.stdout.getReader();
      try {
        const marker = await reader.read();
        assert.equal(
          marker.value?.[0],
          mode === "atomic-after-commit" ? 2 : 1,
          "writer reached the crash point",
        );
        child.kill("SIGKILL");
      } finally {
        reader.releaseLock();
      }
    }
    const status = await child.exited;
    if (mode === "finish") {
      assert.equal(status, 0, "the restarted writer completed");
    } else {
      assert.equal(
        child.signalCode,
        "SIGKILL",
        "the writer died without running cleanup",
      );
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    await child.exited;
  }
}

const inspect = Effect.fnUntraced(function* (
  path: string,
  key: string,
  fixture: Effect.Success<ReturnType<typeof prepare>>,
  expected: { head: 1 | 2; events: 1 | 2; agreement: boolean },
) {
  const { heads, events: resumedAtBaseline } = readRestarted(path, 1);
  const { events: allEvents } = readRestarted(path, 0);
  const head = heads[0];
  assert(head && heads.length === 1);
  assert.deepEqual(
    resumedAtBaseline,
    allEvents,
    "cursor 1 replays its boundary event",
  );
  assert.deepEqual(
    Arr.map(allEvents, (event) => event.seq),
    expected.events === 1 ? [1] : [1, 2],
  );

  const saved = yield* verifyHead(head, key);
  const expectedHead =
    expected.head === 1 ? fixture.baseline : fixture.candidate;
  assert.equal(saved.cid.toString(), expectedHead.commitCid);
  const savedPost = yield* attempt("Read post from saved CAR", () =>
    saved.getRecord(collection, secondKey),
  );
  assert.deepEqual(savedPost, expected.head === 2 ? secondRecord : null);

  let mirror: Repo | null = null;
  for (const row of resumedAtBaseline) {
    const body = decodeFrame(row);
    assert.equal(body.repo, did);
    mirror = yield* replayCommit(row, body, mirror, key);
  }
  const replayed = mirror;
  assert(replayed);
  const replayedPost = yield* attempt("Read post after stream replay", () =>
    replayed.getRecord(collection, secondKey),
  );
  assert.deepEqual(replayedPost, expected.events === 2 ? secondRecord : null);
  assert.equal(
    replayed.cid.equals(saved.cid),
    expected.agreement,
    "replayed commit matches the saved repository",
  );
  return {
    savedCommit: head.commitCid,
    replayedCommit: replayed.cid.toString(),
    sequences: Arr.map(allEvents, (event) => event.seq),
    postSaved: savedPost !== null,
    postReplayed: replayedPost !== null,
  };
});

const restartProbe = Effect.gen(function* () {
  mkdirSync(new URL("dist/", import.meta.url), { recursive: true });
  const runDir = mkdtempSync(`${import.meta.dir}/dist/restart-`);
  const fixture = yield* prepare();
  const cases = [
    { mode: "split-before-event", head: 2, events: 1, agreement: false },
    { mode: "atomic-before-event", head: 1, events: 1, agreement: true },
    { mode: "atomic-after-commit", head: 2, events: 2, agreement: true },
  ] as const;
  for (const test of cases) {
    const path = `${runDir}/${test.mode}.sqlite`;
    seed(path, [fixture.baseline]);
    yield* attempt("Kill writer at the requested checkpoint", () =>
      runChild(path, test.mode, fixture.candidate),
    );
    const result = yield* inspect(path, fixture.signingKey, fixture, test);
    yield* Effect.log(test.mode, result);
    if (test.mode === "atomic-before-event") {
      yield* attempt("Retry the rolled-back write in a new process", () =>
        runChild(path, "finish", fixture.candidate),
      );
      const retried = yield* inspect(path, fixture.signingKey, fixture, {
        head: 2,
        events: 2,
        agreement: true,
      });
      yield* Effect.log("retry after rollback", retried);
    }
  }
  yield* Effect.log(`Restart checks passed. SQLite fixtures: ${runDir}`);
});

const [, , mode, database] = Bun.argv;
if (mode === undefined) {
  await Effect.runPromise(restartProbe);
} else {
  assert(Schema.is(Mode)(mode) && database, "internal writer arguments");
  const commit = decode(new Uint8Array(await Bun.stdin.arrayBuffer()));
  assert(Schema.is(StagedCommit)(commit), "staged commit from parent");
  runWrite(database, mode, commit);
}
