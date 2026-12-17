import assert from "node:assert/strict";
import { decode, decodeAll, encode, type LexValue } from "@atproto/lex-cbor";
import {
  blocksToCarFile,
  MemoryBlockstore,
  Repo,
  verifyDiffCar,
  verifyRepoCar,
  WriteOpAction,
  type RecordCreateOp,
} from "@atproto/repo";
import type { Keypair } from "@atproto/crypto";
import { Array as Arr, DateTime, Effect, Schema } from "effect";
import { attempt, type SpikeError } from "./fixture.js";
import type { SavedEvent, SavedHead, StagedCommit } from "./restart-store.js";

const FrameBody = Schema.Struct({
  seq: Schema.Int,
  repo: Schema.String,
  rev: Schema.String,
  since: Schema.NullOr(Schema.String),
  commit: Schema.Unknown,
  prevData: Schema.optionalKey(Schema.Unknown),
  blocks: Schema.Uint8Array,
  ops: Schema.Array(
    Schema.Struct({
      action: Schema.Literal("create"),
      path: Schema.String,
      cid: Schema.Unknown,
    }),
  ),
});

export const stagePost = Effect.fnUntraced(function* (
  did: string,
  key: Keypair,
  previous: Repo | null,
  post: Omit<RecordCreateOp, "action">,
): Effect.fn.Return<{ repo: Repo; staged: StagedCommit }, SpikeError> {
  const storage = previous?.storage ?? new MemoryBlockstore();
  const operation = { ...post, action: WriteOpAction.Create as const };
  const update = yield* attempt("Sign the repository update", () =>
    previous
      ? previous.formatCommit(operation, key)
      : Repo.formatInitCommit(storage, did, key, [operation]),
  );
  const repo = yield* attempt("Apply fixture write", () =>
    Repo.createFromCommit(storage, update),
  );
  // Both paths use the experiment's in-memory store.
  assert(storage instanceof MemoryBlockstore);
  const snapshot = yield* attempt("Export the repository snapshot", () =>
    blocksToCarFile(repo.cid, storage.blocks),
  );
  const diffCar = yield* attempt("Export the commit diff", () =>
    blocksToCarFile(repo.cid, update.relevantBlocks),
  );
  const path = `${post.collection}/${post.rkey}`;
  const cid = yield* attempt("Find the new record", () => repo.data.get(path));
  assert(cid);
  const event = encode({
    repo: did,
    commit: repo.cid,
    rev: repo.commit.rev,
    since: previous?.commit.rev ?? null,
    ...(previous ? { prevData: previous.commit.data } : {}),
    ops: [{ action: "create", path, cid }],
    blocks: diffCar,
    rebase: false,
    tooBig: false,
    blobs: [],
    time: DateTime.formatIso(yield* DateTime.now),
  });
  const staged: StagedCommit = {
    did,
    commitCid: repo.cid.toString(),
    rev: repo.commit.rev,
    expectedHead: previous?.cid.toString() ?? null,
    snapshot,
    event,
  };
  return { repo, staged };
});

export const verifyHead = Effect.fnUntraced(function* (
  head: SavedHead,
  key: string,
): Effect.fn.Return<Repo, SpikeError> {
  const verified = yield* attempt("Verify saved repository CAR", () =>
    verifyRepoCar(head.snapshot, head.did, key),
  );
  const repo = yield* attempt("Open saved repository", () =>
    Repo.createFromCommit(new MemoryBlockstore(), verified.commit),
  );
  assert.equal(head.commitCid, repo.cid.toString());
  assert.equal(head.rev, repo.commit.rev);
  return repo;
});

export function decodeFrame(row: SavedEvent) {
  // The sequence and body are stored together. Attach the sequence when serving the frame.
  const event = decode<Record<string, LexValue>>(row.event);
  const frame = Buffer.concat([
    encode({ op: 1, t: "#commit" }),
    encode({ ...event, seq: row.seq }),
  ]);
  const [header, body, extra] = Arr.fromIterable(decodeAll(frame));
  assert.deepEqual(header, { op: 1, t: "#commit" });
  assert.equal(extra, undefined);
  assert(Schema.is(FrameBody)(body), "valid commit event envelope");
  assert.equal(body.seq, row.seq);
  return body;
}

export const replayCommit = Effect.fnUntraced(function* (
  row: SavedEvent,
  body: typeof FrameBody.Type,
  previous: Repo | null,
  key: string,
): Effect.fn.Return<Repo, SpikeError> {
  assert.equal(body.since, previous?.commit.rev ?? null);
  assert.equal(String(body.prevData), String(previous?.commit.data));
  const diff = yield* attempt(
    "Verify CAR diff against the replayed repository",
    () => verifyDiffCar(previous, body.blocks, body.repo, key),
  );
  assert.equal(String(body.commit), diff.commit.cid.toString());
  assert.equal(row.commitCid, diff.commit.cid.toString());
  assert.equal(body.rev, diff.commit.rev);
  const write = diff.writes[0];
  assert(write && write.action === WriteOpAction.Create);
  assert.equal(diff.writes.length, 1);
  assert.deepEqual(body.ops, [
    {
      action: "create",
      path: `${write.collection}/${write.rkey}`,
      cid: write.cid,
    },
  ]);
  return yield* attempt("Apply verified event", () =>
    Repo.createFromCommit(
      previous?.storage ?? new MemoryBlockstore(),
      diff.commit,
    ),
  );
});
