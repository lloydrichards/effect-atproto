/**
 * SQLite stores only blocks reachable from each account's current signed head.
 * Retain public commit diffs separately for replay on the host's sequence.
 */
import { Car, LexCbor, Syntax } from "@effect-atproto/core";
import { Array as Arr, Data, Effect, Result, Schema } from "effect";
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

const bindAccount = Effect.fnUntraced(function* (did: string, signer: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS pds_repo (
    did TEXT PRIMARY KEY,
    signer TEXT NOT NULL UNIQUE,
    cid TEXT,
    block_count INTEGER NOT NULL DEFAULT 0
  ) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS pds_repo_block (
    did TEXT NOT NULL,
    cid TEXT NOT NULL,
    bytes BLOB NOT NULL,
    PRIMARY KEY (did, cid)
  ) STRICT`;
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
      WHERE did = ${did} AND (
        (cid IS NULL AND block_count = 0 AND NOT EXISTS (SELECT 1 FROM pds_repo_event WHERE did = ${did}))
        OR (cid IS NOT NULL AND block_count > 0 AND EXISTS (
          SELECT 1 FROM pds_repo_block WHERE did = ${did} AND cid = pds_repo.cid
        ))
      ) AND block_count = (SELECT COUNT(*) FROM pds_repo_block WHERE did = ${did})`.pipe(
      Effect.flatMap(decodeHeads),
      Effect.mapError(operationFailed),
    );

    if (!head) return yield* new RepositoryError({ reason: "MissingHead" });

    if (head.signer !== signer)
      return yield* new RepositoryError({ reason: "BindingMismatch" });

    return head.cid;
  });

  yield* bindAccount(did, signer).pipe(
    Effect.andThen(readHead),
    sql.withTransaction,
  );

  // Finish reading a consistent set of blocks before doing any hashing or signing.
  const read = Effect.gen(function* () {
    const root = yield* readHead;

    const blocks = yield* sql`SELECT cid, bytes FROM pds_repo_block
      WHERE did = ${did} ORDER BY cid`.pipe(Effect.flatMap(decodeBlocks));

    return { root, blocks };
  }).pipe(
    sql.withTransaction,
    Effect.flatMap(
      Effect.fnUntraced(function* ({ root, blocks }) {
        const car = root === null ? null : yield* Car.write([root], blocks);

        return {
          cid: root === null ? null : Syntax.Cid.make(root.toString()),
          car,
          ids: new Set(Arr.map(blocks, (block) => block.cid.toString())),
        };
      }),
    ),
    Effect.catchTags({
      SqlError: (cause) => Effect.fail(operationFailed(cause)),
      CarEncodeError: (cause) => Effect.fail(operationFailed(cause)),
      SchemaError: (cause) => Effect.fail(operationFailed(cause)),
    }),
  );

  const commit = Effect.fnUntraced(function* (
    previous: Effect.Success<typeof read>,
    cid: string,
    snapshot: Uint8Array,
    event: Uint8Array,
  ) {
    const archive = yield* Car.read(snapshot, { cborOnly: true }).pipe(
      Effect.mapError(operationFailed),
    );

    if (archive.roots.length !== 1 || archive.roots[0]?.toString() !== cid)
      return yield* new RepositoryError({ reason: "MissingHead" });

    // Compare complete reachability. Two record paths can share a block.
    const obsolete = new Set(previous.ids);

    const added = Arr.filterMap(archive.blocks, (block) => {
      const id = block.cid.toString();

      return obsolete.delete(id)
        ? Result.fail(undefined)
        : Result.succeed({ did, cid: id, bytes: block.bytes });
    });

    const span = yield* Effect.option(Effect.currentSpan);

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const updated =
          yield* sql`UPDATE pds_repo SET cid = ${cid}, block_count = ${archive.blocks.length}
        WHERE did = ${did} AND signer = ${signer} AND cid IS ${previous.cid} RETURNING cid`;

        if (updated.length === 0) return false;

        yield* Effect.forEach(
          Arr.chunksOf(added, 128),
          (rows) => sql`INSERT INTO pds_repo_block ${sql.insert(rows)}`,
          { discard: true },
        );

        yield* Effect.forEach(
          Arr.chunksOf([...obsolete], 128),
          (ids) =>
            sql`DELETE FROM pds_repo_block WHERE did = ${did} AND ${sql.in("cid", ids)}`,
          { discard: true },
        );

        yield* sql`INSERT INTO pds_repo_event (did, body) VALUES (${did}, ${event})`;

        // The live tail can read the event immediately after commit.
        yield* rememberCommitSpan(cid, "pds", span);

        return true;
      }),
    );
  });

  return { read, commit };
});
