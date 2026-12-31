/**
 * SQLite stores only blocks reachable from each account's current signed head.
 * Retain public commit diffs separately for replay on the host's sequence.
 */
import { Car, LexCbor, SignedRepo, Syntax } from "@effect-atproto/core";
import {
  Array as Arr,
  Data,
  Effect,
  Option,
  Result,
  Schema,
  String as Text,
} from "effect";
import { SqlClient } from "effect/sql";
import { rememberCommitSpan } from "../../../../infra/PostTraceContext.js";

export class RepositoryError extends Data.TaggedError("PdsRepositoryError")<{
  readonly reason: "BindingMismatch" | "MissingHead" | "OperationFailed";
  readonly cause?: unknown;
}> {}

export const operationFailed = (cause: unknown) =>
  new RepositoryError({ reason: "OperationFailed", cause });

const decodeHeads = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      cid: Schema.NullOr(LexCbor.CidLinkFromString),
      signer: Syntax.Did,
    }),
  ),
);

const decodeBlocks = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      cid: LexCbor.CidLinkFromString,
      bytes: Schema.Uint8Array,
    }),
  ),
);

const decodePage = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ path: Schema.String, cid: Syntax.Cid })),
);

const decodeBytes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ bytes: Schema.Uint8Array })),
);

const bindAccount = Effect.fnUntraced(function* (did: string, signer: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS pds_repo (
    did TEXT PRIMARY KEY,
    signer TEXT NOT NULL UNIQUE,
    cid TEXT,
    block_count INTEGER NOT NULL DEFAULT 0,
    index_dirty INTEGER NOT NULL DEFAULT 0
  ) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS pds_repo_block (
    did TEXT NOT NULL,
    cid TEXT NOT NULL,
    bytes BLOB NOT NULL,
    PRIMARY KEY (did, cid)
  ) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS pds_repo_record (
    did TEXT NOT NULL,
    path TEXT NOT NULL,
    cid TEXT NOT NULL,
    PRIMARY KEY (did, path)
  ) STRICT`;
  yield* sql`CREATE INDEX IF NOT EXISTS pds_record_cid ON pds_repo_record (did, cid)`;
  // Only a successful commit clears the flag. Refuse reads and collection
  // after an out-of-band block or index change, even on a live host.
  yield* sql`CREATE TRIGGER IF NOT EXISTS pds_record_added AFTER INSERT ON pds_repo_record
    BEGIN UPDATE pds_repo SET index_dirty = 1 WHERE did = NEW.did; END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS pds_record_changed AFTER UPDATE ON pds_repo_record
    BEGIN UPDATE pds_repo SET index_dirty = 1 WHERE did IN (OLD.did, NEW.did); END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS pds_record_removed AFTER DELETE ON pds_repo_record
    BEGIN UPDATE pds_repo SET index_dirty = 1 WHERE did = OLD.did; END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS pds_block_added AFTER INSERT ON pds_repo_block
    BEGIN UPDATE pds_repo SET block_count = block_count + 1, index_dirty = 1 WHERE did = NEW.did; END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS pds_block_changed AFTER UPDATE ON pds_repo_block
    BEGIN UPDATE pds_repo SET index_dirty = 1 WHERE did IN (OLD.did, NEW.did); END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS pds_block_removed AFTER DELETE ON pds_repo_block
    BEGIN UPDATE pds_repo SET block_count = block_count - 1, index_dirty = 1 WHERE did = OLD.did; END`;
  yield* sql`CREATE TABLE IF NOT EXISTS pds_repo_event (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    did TEXT NOT NULL,
    body BLOB NOT NULL
  ) STRICT`;
  yield* sql`CREATE INDEX IF NOT EXISTS pds_repo_history ON pds_repo_event (did)`;

  const conflicts = yield* sql`SELECT did FROM pds_repo
    WHERE (did = ${did} AND signer <> ${signer})
       OR (signer = ${signer} AND did <> ${did})`;

  if (conflicts.length > 0)
    return yield* new RepositoryError({ reason: "BindingMismatch" });

  return yield* sql`INSERT INTO pds_repo (did, signer)
    SELECT ${did}, ${signer}
    WHERE NOT EXISTS (SELECT 1 FROM pds_repo_event WHERE did = ${did})
      AND NOT EXISTS (SELECT 1 FROM pds_repo_block WHERE did = ${did})
      AND NOT EXISTS (SELECT 1 FROM pds_repo_record WHERE did = ${did})
    ON CONFLICT (did) DO NOTHING`;
});

/** Bind the active blocks and head comparison to one DID and its signing key. */
export const blockStore = Effect.fnUntraced(function* (
  did: string,
  signer: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const readHead = Effect.gen(function* () {
    const [head] = yield* sql`SELECT cid, signer FROM pds_repo
      WHERE did = ${did} AND index_dirty = 0 AND (
        (cid IS NULL AND block_count = 0 AND NOT EXISTS (SELECT 1 FROM pds_repo_event WHERE did = ${did}))
        OR (cid IS NOT NULL AND block_count > 0 AND EXISTS (
          SELECT 1 FROM pds_repo_block WHERE did = ${did} AND cid = pds_repo.cid
        ))
      )`.pipe(Effect.flatMap(decodeHeads), Effect.mapError(operationFailed));

    if (!head) return yield* new RepositoryError({ reason: "MissingHead" });

    if (head.signer !== signer)
      return yield* new RepositoryError({ reason: "BindingMismatch" });

    return Option.fromNullishOr(head.cid);
  });

  const get = (cid: LexCbor.CidLink) =>
    sql`SELECT bytes FROM pds_repo_block WHERE did = ${did} AND cid = ${cid.toString()}`.pipe(
      Effect.flatMap(decodeBytes),
      Effect.map((rows) => Option.fromNullishOr(rows[0]?.bytes)),
      Effect.mapError(
        (cause) =>
          new SignedRepo.RepositoryError({
            operation: "read",
            message: "Could not read a stored block.",
            cause,
          }),
      ),
    );

  // Compare all paths, including missing index entries, before trusting the
  // index for pagination or deletion. The tree walk skips record bodies.
  const checkIndex = Effect.gen(function* () {
    const root = yield* readHead;
    const repository = yield* SignedRepo.Repository;
    const view = yield* repository.openBlocks({ did, root, get });
    const leaves = yield* view.recordIndex;

    const rows = yield* sql`SELECT r.path, b.cid FROM pds_repo_record r
      LEFT JOIN pds_repo_block b ON b.did = r.did AND b.cid = r.cid
      WHERE r.did = ${did} ORDER BY r.path`.pipe(Effect.flatMap(decodePage));

    if (
      rows.length !== leaves.length ||
      !Arr.every(
        leaves,
        ({ path, cid }, index) =>
          rows[index]?.path === path && rows[index].cid === cid.toString(),
      )
    )
      return yield* new RepositoryError({ reason: "MissingHead" });

    return undefined;
  }).pipe(
    Effect.scoped,
    Effect.catchTags({
      SignedRepositoryError: (cause) => Effect.fail(operationFailed(cause)),
      SchemaError: (cause) => Effect.fail(operationFailed(cause)),
    }),
  );

  yield* bindAccount(did, signer).pipe(
    Effect.andThen(checkIndex),
    sql.withTransaction,
  );

  // Record keys are ASCII. Both directions seek from an exclusive cursor.
  const page = (
    collection: string,
    limit: number,
    cursor: Option.Option<string>,
    ascending: boolean,
  ) => {
    const prefix = collection + "/";
    const end = prefix + "\x7f";

    const bound = Option.getOrUndefined(
      Option.map(cursor, (value) => prefix + value),
    );

    const lower = ascending && bound !== undefined ? bound : prefix;
    const upper = !ascending && bound !== undefined ? bound : end;
    const order = ascending ? sql`ASC` : sql`DESC`;

    return sql`SELECT path, cid FROM pds_repo_record
      WHERE did = ${did} AND path > ${lower} AND path < ${upper}
      ORDER BY path ${order} LIMIT ${limit + 1}`.pipe(
      Effect.flatMap(decodePage),
      Effect.map((rows) =>
        Arr.map(rows, ({ path, cid }) => ({
          rkey: Text.slice(path, prefix.length),
          cid,
        })),
      ),
    );
  };

  const snapshot = Effect.gen(function* () {
    const root = yield* readHead;

    if (Option.isNone(root)) return Option.none();

    const blocks = yield* sql`SELECT cid, bytes FROM pds_repo_block
      WHERE did = ${did} ORDER BY cid`.pipe(Effect.flatMap(decodeBlocks));

    return Option.some({ root: root.value, blocks });
  }).pipe(
    sql.withTransaction,
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: ({ root, blocks }) =>
          Car.write([root], blocks).pipe(Effect.asSome),
      }),
    ),
    Effect.catchTags({
      SqlError: (cause) => Effect.fail(operationFailed(cause)),
      CarEncodeError: (cause) => Effect.fail(operationFailed(cause)),
      SchemaError: (cause) => Effect.fail(operationFailed(cause)),
    }),
  );

  const persistBlocks = Effect.fnUntraced(function* (
    staged: SignedRepo.StagedBlocks,
  ) {
    const added = Arr.map(staged.added, ({ cid, bytes }) => ({
      did,
      cid: cid.toString(),
      bytes,
    }));

    const changed = Arr.filterMap(staged.diff.ops, (op) =>
      op.cid === null
        ? Result.fail(undefined)
        : Result.succeed({ did, path: op.path, cid: op.cid.toString() }),
    );

    const deleted = Arr.filterMap(staged.diff.ops, (op) =>
      op.cid === null ? Result.succeed(op.path) : Result.fail(undefined),
    );

    yield* Effect.forEach(
      Arr.chunksOf(added, 128),
      (rows) =>
        sql`INSERT INTO pds_repo_block ${sql.insert(rows)} ON CONFLICT (did, cid) DO NOTHING`,
      { discard: true },
    );

    if (deleted.length > 0)
      yield* sql`DELETE FROM pds_repo_record WHERE did = ${did} AND ${sql.in("path", deleted)}`;

    if (Arr.isArrayNonEmpty(changed))
      yield* sql`INSERT INTO pds_repo_record ${sql.insert(changed)}
      ON CONFLICT (did, path) DO UPDATE SET cid = excluded.cid`;

    // The peer reports removed leaves per path. A move or a second path can
    // keep a leaf alive, so consult the final index before collecting it.
    const obsolete = Arr.map(staged.removed, (cid) => cid.toString());

    yield* Effect.forEach(
      Arr.chunksOf(obsolete, 128),
      (
        ids,
      ) => sql`DELETE FROM pds_repo_block WHERE did = ${did} AND ${sql.in("cid", ids)}
      AND NOT EXISTS (SELECT 1 FROM pds_repo_record WHERE did = ${did} AND cid = pds_repo_block.cid)`,
      { discard: true },
    );
  });

  const commit = Effect.fnUntraced(function* (
    previous: Option.Option<LexCbor.CidLink>,
    staged: SignedRepo.StagedBlocks,
    event: Uint8Array,
  ) {
    const cid = staged.diff.commit.toString();
    const prior = Option.map(previous, (root) => root.toString());
    const span = yield* Effect.option(Effect.currentSpan);

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const updated = yield* sql`UPDATE pds_repo SET cid = ${cid}
          WHERE did = ${did} AND signer = ${signer} AND index_dirty = 0 AND cid IS ${Option.getOrNull(prior)} RETURNING cid`;

        if (updated.length === 0) return false;
        yield* persistBlocks(staged);
        yield* sql`UPDATE pds_repo SET index_dirty = 0 WHERE did = ${did}`;
        yield* sql`INSERT INTO pds_repo_event (did, body) VALUES (${did}, ${event})`;

        // The live tail can read the event immediately after commit.
        yield* rememberCommitSpan(cid, "pds", span);

        return true;
      }),
    );
  });

  return { readHead, get, page, snapshot, commit };
});
