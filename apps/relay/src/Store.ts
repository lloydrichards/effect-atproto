/**
 * Persist a cursor per provider stream, a verified snapshot per DID and one
 * independently sequenced Relay log.
 */
import { LexCbor } from "effect-atproto";
import { Commit, subscribeRepos } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Context,
  Data,
  Effect,
  Layer,
  Schema,
  Stream,
} from "effect";
import { SqlClient } from "effect/sql";
import type { RelaySource } from "./Verify.js";

class StoreError extends Data.TaggedError("RelayStoreError")<{
  readonly reason:
    | "AccountMoved"
    | "BindingMismatch"
    | "CheckpointChanged"
    | "MissingAccount"
    | "MissingUpstream"
    | "UpstreamMismatch"
    | "StorageFailure";
  readonly cause?: unknown;
}> {}

class FutureCursor extends Data.TaggedError("RelayFutureCursor") {}

interface Checkpoint {
  readonly cursor: number;
  readonly body: Uint8Array | null;
}

/** The upstream identity event and the cursor it must replace. */
export interface IdentityBoundary {
  readonly expected: number;
  readonly cursor: number;
  readonly body: Uint8Array;
}

interface Head {
  readonly snapshot: Uint8Array | null;
  readonly needsSnapshot: number;
}

interface AcceptedEvent {
  readonly cursor: number;
  readonly snapshot: Uint8Array;
  readonly body: Uint8Array;
  readonly upstreamBody?: Uint8Array | undefined;
}

const endpoint = subscribeRepos.nsid;
const decodeCommit = Schema.decodeEffect(LexCbor.from(Commit));

const toStoreError = (cause: unknown) =>
  cause instanceof StoreError
    ? cause
    : new StoreError({ reason: "StorageFailure", cause });

const initialize = Effect.fn("RelayStore.initialize")(function* (
  sql: SqlClient.SqlClient,
  sources: ReadonlyArray<RelaySource>,
) {
  const [legacy] =
    yield* sql`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'relay_source'`;

  yield* sql`CREATE TABLE IF NOT EXISTS relay_provider (
    origin TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    cursor INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (origin, endpoint)
  ) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS relay_account (
    did TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    signing_key TEXT NOT NULL,
    snapshot BLOB,
    needs_snapshot INTEGER NOT NULL DEFAULT 0
  ) STRICT`;

  // SQLite cannot change the old UNIQUE (origin, upstream_seq) in place.
  if (legacy) yield* sql`ALTER TABLE relay_event RENAME TO relay_event_old`;

  yield* sql`CREATE TABLE IF NOT EXISTS relay_event (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    origin TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    upstream_seq INTEGER NOT NULL,
    body BLOB NOT NULL,
    upstream_body BLOB,
    UNIQUE (origin, endpoint, upstream_seq)
  ) STRICT`;

  if (legacy) {
    yield* sql`INSERT INTO relay_provider (origin, endpoint, cursor)
      SELECT origin, ${endpoint}, cursor FROM relay_source`;
    yield* sql`INSERT INTO relay_account (did, origin, signing_key, snapshot)
      SELECT did, origin, signing_key, snapshot FROM relay_source`;
    yield* sql`INSERT INTO relay_event (seq, origin, endpoint, upstream_seq, body, upstream_body)
      SELECT seq, origin, ${endpoint}, upstream_seq, body, upstream_body FROM relay_event_old`;
    yield* sql`DROP TABLE relay_event_old`;
    yield* sql`DROP TABLE relay_source`;
  }

  // Keep the startup binding separate from the current DID-directed route.
  yield* sql`CREATE TABLE IF NOT EXISTS relay_authority (
    did TEXT PRIMARY KEY,
    origin TEXT NOT NULL
  ) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS relay_identity (
    origin TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    seq INTEGER NOT NULL,
    body BLOB NOT NULL,
    PRIMARY KEY (origin, endpoint)
  ) STRICT`;

  const saved = yield* sql<{
    did: string;
    origin: string;
    signing_key: string;
  }>`
    SELECT did, origin, signing_key FROM relay_account`;

  if (saved.length > 0) {
    const configured = new Map(
      Arr.map(sources, (source) => [source.did, source] as const),
    );

    if (configured.size !== sources.length || saved.length !== sources.length)
      return yield* new StoreError({ reason: "UpstreamMismatch" });

    for (const row of saved) {
      const source = configured.get(row.did);

      if (
        source?.origin !== row.origin ||
        (source.signingKey ?? "") !== row.signing_key
      )
        return yield* new StoreError({ reason: "BindingMismatch" });
    }

    return;
  }

  for (const source of sources) {
    yield* sql`INSERT INTO relay_provider (origin, endpoint) VALUES (${source.origin}, ${endpoint})
      ON CONFLICT (origin, endpoint) DO NOTHING`;
    yield* sql`INSERT INTO relay_account (did, origin, signing_key)
      VALUES (${source.did}, ${source.origin}, ${source.signingKey ?? ""})`;
  }
});

/** Read verified heads, commit provider progress and replay the downstream log. */
export class RelayStore extends Context.Service<
  RelayStore,
  {
    /** Restore the current origin without changing the configured trust policy. */
    readonly activeOrigin: (did: string) => Effect.Effect<string, StoreError>;
    /** Move authority and checkpoint the identity hint in one transaction. */
    readonly refresh: (
      origin: string,
      source: RelaySource,
      boundary?: IdentityBoundary,
    ) => Effect.Effect<void, StoreError>;
    readonly checkpoint: (
      origin: string,
    ) => Effect.Effect<Checkpoint, StoreError>;
    readonly head: (did: string) => Effect.Effect<Head, StoreError>;
    /** Remember an expired cursor for every account, even across reconnects. */
    readonly requireSnapshots: (
      origin: string,
    ) => Effect.Effect<void, StoreError>;
    readonly append: (
      source: RelaySource,
      expected: number,
      previous: Head,
      event: AcceptedEvent,
    ) => Effect.Effect<void, StoreError>;
    readonly events: (
      cursor: number | undefined,
    ) => Stream.Stream<Commit, FutureCursor | StoreError>;
  }
>()("@repo/relay/Store") {
  /** Open or migrate the Relay database with the same account bindings. */
  static readonly layer = (sources: ReadonlyArray<RelaySource>) =>
    Layer.effect(
      RelayStore,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* initialize(sql, sources).pipe(
          Effect.andThen(sql`INSERT OR IGNORE INTO relay_authority (did, origin)
              SELECT did, origin FROM relay_account`),
          sql.withTransaction,
          Effect.mapError(toStoreError),
        );

        const checkpoint = Effect.fn("RelayStore.checkpoint")(function* (
          origin: string,
        ) {
          const [row] = yield* sql<Checkpoint>`
            SELECT provider.cursor, COALESCE(hint.body, event.upstream_body, event.body) AS body
            FROM relay_provider AS provider
            LEFT JOIN relay_identity AS hint
              ON hint.origin = provider.origin AND hint.endpoint = provider.endpoint
              AND hint.seq = provider.cursor
            LEFT JOIN relay_event AS event
              ON event.origin = provider.origin AND event.endpoint = provider.endpoint
              AND event.upstream_seq = provider.cursor
            WHERE provider.origin = ${origin} AND provider.endpoint = ${endpoint}
          `;

          if (!row) return yield* new StoreError({ reason: "MissingUpstream" });

          return row;
        }, Effect.mapError(toStoreError));

        const head = Effect.fn("RelayStore.head")(function* (did: string) {
          const [row] = yield* sql<Head>`
            SELECT snapshot, needs_snapshot AS needsSnapshot FROM relay_account WHERE did = ${did}
          `;

          if (!row) return yield* new StoreError({ reason: "MissingAccount" });

          return row;
        }, Effect.mapError(toStoreError));

        const requireSnapshots = (origin: string) =>
          sql`UPDATE relay_account SET needs_snapshot = 1 WHERE did IN
            (SELECT did FROM relay_authority WHERE origin = ${origin})`.pipe(
            Effect.asVoid,
            Effect.mapError(toStoreError),
          );

        const advance = Effect.fnUntraced(function* (
          origin: string,
          expected: number,
          cursor: number,
        ) {
          const updated = yield* sql`
              UPDATE relay_provider SET cursor = ${cursor}
              WHERE origin = ${origin} AND endpoint = ${endpoint} AND cursor = ${expected}
                AND cursor < ${cursor} RETURNING cursor
            `;

          if (updated.length === 0)
            return yield* new StoreError({ reason: "CheckpointChanged" });
        });

        const activeOrigin = Effect.fn("RelayStore.activeOrigin")(function* (
          did: string,
        ) {
          const [row] = yield* sql<{
            origin: string;
          }>`SELECT origin FROM relay_authority WHERE did = ${did}`;

          if (!row) return yield* new StoreError({ reason: "MissingAccount" });

          return row.origin;
        }, Effect.mapError(toStoreError));

        const refresh = Effect.fn("RelayStore.refresh")(
          function* (
            origin: string,
            source: RelaySource,
            boundary?: IdentityBoundary,
          ) {
            const changed =
              yield* sql`UPDATE relay_authority SET origin = ${source.origin}
              WHERE did = ${source.did} AND origin = ${origin} RETURNING did`;

            if (!changed.length)
              return yield* new StoreError({ reason: "AccountMoved" });

            if (source.origin !== origin)
              yield* sql`INSERT INTO relay_provider (origin, endpoint) VALUES (${source.origin}, ${endpoint})
                ON CONFLICT (origin, endpoint) DO NOTHING`;

            if (boundary) {
              yield* advance(origin, boundary.expected, boundary.cursor);
              yield* sql`INSERT INTO relay_identity (origin, endpoint, seq, body)
                VALUES (${origin}, ${endpoint}, ${boundary.cursor}, ${boundary.body})
                ON CONFLICT (origin, endpoint) DO UPDATE SET seq = excluded.seq, body = excluded.body`;
            }
          },
          sql.withTransaction,
          Effect.mapError(toStoreError),
        );

        const append = Effect.fn("RelayStore.append")(
          function* (
            { origin, did }: RelaySource,
            expected: number,
            previous: Head,
            event: AcceptedEvent,
          ) {
            yield* advance(origin, expected, event.cursor);

            const account = yield* sql`
              UPDATE relay_account SET snapshot = ${event.snapshot}, needs_snapshot = 0
              WHERE did = ${did} AND snapshot IS ${previous.snapshot}
                AND needs_snapshot = ${previous.needsSnapshot}
                AND EXISTS (
                SELECT 1 FROM relay_authority WHERE did = ${did} AND origin = ${origin}
              ) RETURNING did
            `;

            if (account.length === 0)
              return yield* new StoreError({ reason: "CheckpointChanged" });

            yield* sql`INSERT INTO relay_event (origin, endpoint, upstream_seq, body, upstream_body)
              VALUES (${origin}, ${endpoint}, ${event.cursor}, ${event.body}, ${event.upstreamBody ?? null})`;
          },
          sql.withTransaction,
          Effect.mapError(toStoreError),
        );

        const next = Effect.fn("RelayStore.next")(function* (after: number) {
          while (true) {
            const [row] = yield* sql<{ seq: number; body: Uint8Array }>`
              SELECT seq, body FROM relay_event WHERE seq > ${after} ORDER BY seq LIMIT 1
            `;

            if (row !== undefined) {
              const event = yield* decodeCommit(row.body);

              return { ...event, seq: row.seq };
            }

            yield* Effect.sleep("100 millis");
          }
        }, Effect.mapError(toStoreError));

        const events = (cursor: number | undefined) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const [row] = yield* sql<{
                seq: number;
              }>`SELECT COALESCE(MAX(seq), 0) AS seq FROM relay_event`.pipe(
                Effect.mapError(toStoreError),
              );

              const tip = row?.seq ?? 0;

              if (cursor !== undefined && cursor > tip)
                return yield* new FutureCursor();

              const after =
                cursor === undefined ? tip : Math.max(0, cursor - 1);

              return Stream.unfold(after, (seq) =>
                next(seq).pipe(
                  Effect.map((event) => [event, event.seq] as const),
                ),
              );
            }),
          );

        return RelayStore.of({
          activeOrigin,
          refresh,
          checkpoint,
          head,
          requireSnapshots,
          append,
          events,
        });
      }),
    );
}
