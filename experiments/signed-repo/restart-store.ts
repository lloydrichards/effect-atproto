import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
import { Schema } from "effect";

export const StagedCommit = Schema.Struct({
  did: Schema.String,
  commitCid: Schema.String,
  rev: Schema.String,
  snapshot: Schema.Uint8Array,
  expectedHead: Schema.NullOr(Schema.String),
  event: Schema.Uint8Array,
});

export type StagedCommit = typeof StagedCommit.Type;
export type SavedHead = Pick<
  StagedCommit,
  "did" | "commitCid" | "rev" | "snapshot"
>;
export type SavedEvent = Pick<StagedCommit, "commitCid" | "event"> & {
  readonly seq: number;
};

export function openDatabase(path: string) {
  const db = new Database(path, { strict: true });
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL");
  return db;
}

export function saveHead(db: Database, commit: StagedCommit) {
  const change = db
    .query<never, [string, string, Uint8Array, string, string | null]>(`
    UPDATE repo_head SET commitCid = ?, rev = ?, snapshot = ?
    WHERE did = ? AND commitCid IS ?
  `)
    .run(
      commit.commitCid,
      commit.rev,
      commit.snapshot,
      commit.did,
      commit.expectedHead,
    );
  assert.equal(
    change.changes,
    1,
    "the repository head changed before the write",
  );
}

export function saveEvent(db: Database, commit: StagedCommit) {
  const row = db
    .query<{ seq: number }, [string, Uint8Array]>(`
    INSERT INTO sync_events (commitCid, event) VALUES (?, ?) RETURNING seq
  `)
    .get(commit.commitCid, commit.event);
  assert(row, "SQLite assigned a stream sequence");
  return row.seq;
}

export function seed(path: string, baselines: ReadonlyArray<StagedCommit>) {
  using db = openDatabase(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(`
    CREATE TABLE repo_head (
      did TEXT PRIMARY KEY,
      commitCid TEXT NOT NULL,
      rev TEXT NOT NULL,
      snapshot BLOB NOT NULL
    ) STRICT;
    CREATE TABLE sync_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      commitCid TEXT NOT NULL UNIQUE,
      event BLOB NOT NULL
    ) STRICT;
  `);
  const insert = db.query<never, [string, string, string, Uint8Array]>(`
    INSERT INTO repo_head (did, commitCid, rev, snapshot) VALUES (?, ?, ?, ?)
  `);
  db.transaction(() => {
    for (const commit of baselines) {
      insert.run(commit.did, commit.commitCid, commit.rev, commit.snapshot);
      saveEvent(db, commit);
    }
  }).immediate();
}

export function readRestarted(path: string, cursor: number) {
  using db = new Database(path, { readonly: true, strict: true });
  return db.transaction(() => {
    const heads = db
      .query<SavedHead, []>(
        "SELECT did, commitCid, rev, snapshot FROM repo_head ORDER BY did",
      )
      .all();
    const events = db
      .query<SavedEvent, [number]>(`
      SELECT seq, commitCid, event FROM sync_events WHERE seq >= ? ORDER BY seq
    `)
      .all(cursor);
    return { heads, events };
  })();
}
