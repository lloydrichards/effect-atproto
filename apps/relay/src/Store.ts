/**
 * Persist a cursor per provider stream, a verified snapshot per DID and one
 * independently sequenced Relay log.
 */
import { LexCbor } from "@effect-atproto/core";
import {
  Account,
  Commit,
  type RelayEvent,
  subscribeRepos,
  SyncEvent,
} from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Schema,
  Stream,
} from "effect";
import { SqlClient } from "effect/sql";
import {
  decodeEventRows,
  decodeEventTip,
} from "../../../infra/RepoEventRows.js";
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

const CheckpointRow = Schema.Struct({
  cursor: Schema.Int,
  body: Schema.NullOr(Schema.Uint8Array),
});

type Checkpoint = typeof CheckpointRow.Type;

const decodeCheckpoint = Schema.decodeUnknownEffect(CheckpointRow);

/** An upstream event that advances the cursor without adding a downstream commit. */
export interface UpstreamBoundary {
  readonly expected: number;
  readonly cursor: number;
  readonly body: Uint8Array;
}

type AccountBoundary =
  | (UpstreamBoundary & { readonly upstreamBody?: Uint8Array })
  | { readonly cursor: null; readonly body: Uint8Array };

const Head = Schema.Struct({
  snapshot: Schema.NullOr(Schema.Uint8Array),
  needsSnapshot: Schema.Int,
  detached: Schema.Int,
  statusPending: Schema.Int,
  inactive: Schema.Int,
  activation: Schema.NullOr(Schema.Int),
});

export type Head = typeof Head.Type;

const decodeHead = Schema.decodeUnknownEffect(Head);

interface AcceptedEvent {
  readonly cursor: number;
  readonly snapshot: Uint8Array;
  readonly body: Uint8Array;
  readonly upstreamBody?: Uint8Array;
}

const decodeBindings = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      did: Schema.String,
      origin: Schema.String,
      signing_key: Schema.String,
    }),
  ),
);

const decodeExpired = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ did: Schema.String })),
);

const decodeResets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ body: Schema.Uint8Array })),
);

const decodeOrigins = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ origin: Schema.String })),
);

const endpoint = subscribeRepos.nsid;

const decodeEvent = Schema.decodeEffect(
  LexCbor.from(Schema.Union([Commit, Account, SyncEvent])),
);

const isStoreError = Schema.is(Schema.instanceOf(StoreError));

const toStoreError = (cause: unknown) =>
  isStoreError(cause)
    ? cause
    : new StoreError({ reason: "StorageFailure", cause });

const migrateStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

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

  const [hasLifecycle] =
    yield* sql`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'relay_inactive'`;

  yield* sql`CREATE TABLE IF NOT EXISTS relay_inactive (
    did TEXT PRIMARY KEY,
    activation INTEGER
  ) STRICT`;

  // Pending work after a gap runs in order, from status (2) to snapshot (1)
  // to a verified head without a retained event (0).
  yield* sql`CREATE TABLE IF NOT EXISTS relay_expiry (
    did TEXT PRIMARY KEY,
    pending INTEGER NOT NULL
  ) STRICT`;

  // Before account events, pending snapshots had no preceding status check.
  // Creating relay_inactive in this transaction marks the upgrade complete.
  if (!hasLifecycle)
    yield* sql`UPDATE relay_expiry SET pending = 2 WHERE pending = 1`;

  // A snapshot recovered without a retained frame has no provider sequence.
  // SQLite requires rebuilding the table to drop the old NOT NULL constraint.
  const [required] = yield* sql`SELECT 1 FROM pragma_table_info('relay_event')
    WHERE name = 'upstream_seq' AND "notnull" = 1`;

  if (legacy || required)
    yield* sql`ALTER TABLE relay_event RENAME TO relay_event_old`;

  yield* sql`CREATE TABLE IF NOT EXISTS relay_event (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    origin TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    upstream_seq INTEGER,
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
  } else if (required) {
    yield* sql`INSERT INTO relay_event (seq, origin, endpoint, upstream_seq, body, upstream_body)
      SELECT seq, origin, endpoint, upstream_seq, body, upstream_body FROM relay_event_old`;
    yield* sql`DROP TABLE relay_event_old`;
  }
});

const initializeStore = Effect.fn("RelayStore.initialize")(function* (
  sources: ReadonlyArray<RelaySource>,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* migrateStore;

  // Keep the startup binding separate from the current DID-directed route.
  yield* sql`CREATE TABLE IF NOT EXISTS relay_authority (
    did TEXT PRIMARY KEY,
    origin TEXT NOT NULL
  ) STRICT`;
  // relay_identity also holds signed reset boundaries for unchanged heads.
  yield* sql`CREATE TABLE IF NOT EXISTS relay_identity (
    origin TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    seq INTEGER NOT NULL,
    body BLOB NOT NULL,
    PRIMARY KEY (origin, endpoint)
  ) STRICT`;

  // Uncommitted resets can be replayed after a key rotation. Keep the
  // original frame until the provider cursor covers its sequence.
  yield* sql`CREATE TABLE IF NOT EXISTS relay_reset (
    origin TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    seq INTEGER NOT NULL,
    body BLOB NOT NULL,
    PRIMARY KEY (origin, endpoint, seq)
  ) STRICT`;

  const saved = yield* sql`
    SELECT did, origin, signing_key FROM relay_account`.pipe(
    Effect.flatMap(decodeBindings),
  );

  if (saved.length > 0) {
    const configured = new Map(
      Arr.map(sources, (source) => [source.did, source] as const),
    );

    if (configured.size !== sources.length || saved.length !== sources.length)
      return yield* new StoreError({ reason: "UpstreamMismatch" });

    const mismatch = Arr.some(saved, (row) => {
      const source = configured.get(row.did);

      return (
        source?.origin !== row.origin ||
        (source.signingKey ?? "") !== row.signing_key
      );
    });

    if (mismatch) return yield* new StoreError({ reason: "BindingMismatch" });

    return undefined;
  }

  return yield* Effect.forEach(
    sources,
    (source) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO relay_provider (origin, endpoint) VALUES (${source.origin}, ${endpoint})
      ON CONFLICT (origin, endpoint) DO NOTHING`;
        yield* sql`INSERT INTO relay_account (did, origin, signing_key)
      VALUES (${source.did}, ${source.origin}, ${source.signingKey ?? ""})`;
      }),
    { discard: true },
  );
});

/** Read verified heads, commit provider progress and replay the downstream log. */
export class RelayStore extends Context.Service<
  RelayStore,
  {
    /** Restore the current origin without changing the configured trust policy. */
    readonly activeOrigin: (did: string) => Effect.Effect<string, StoreError>;
    /** Confirm or move authority and save an optional replay boundary atomically. */
    readonly refresh: (
      origin: string,
      source: RelaySource,
      boundary?: UpstreamBoundary | "pendingStatus",
    ) => Effect.Effect<void, StoreError>;
    readonly pendingReset: (
      origin: string,
      seq: number,
    ) => Effect.Effect<Option.Option<Uint8Array>, StoreError>;
    readonly rememberReset: (
      origin: string,
      seq: number,
      body: Uint8Array,
    ) => Effect.Effect<void, StoreError>;
    readonly checkpoint: (
      origin: string,
    ) => Effect.Effect<Checkpoint, StoreError>;
    readonly head: (did: string) => Effect.Effect<Head, StoreError>;
    /** Remember pending recovery for one DID or the whole provider across reconnects. */
    readonly requireSnapshots: (
      origin: string,
      did?: string,
    ) => Effect.Effect<void, StoreError>;
    /** DIDs whose last update might have fallen outside the retained window. */
    readonly expired: (
      origin: string,
    ) => Effect.Effect<ReadonlyArray<string>, StoreError>;
    /** Recheck hosting if the snapshot disappeared during recovery. */
    readonly recheckStatus: (
      source: RelaySource,
      previous: Head,
    ) => Effect.Effect<void, StoreError>;
    /** Install a verified snapshot without inventing a provider cursor. */
    readonly reconcile: (
      source: RelaySource,
      previous: Head,
      snapshot: Head["snapshot"],
      body: Checkpoint["body"],
    ) => Effect.Effect<void, StoreError>;
    /** Publish the provider's status and update the reconciliation requirement atomically. */
    readonly account: (
      source: RelaySource,
      boundary: AccountBoundary,
      active: boolean,
    ) => Effect.Effect<void, StoreError>;
    readonly append: (
      source: RelaySource,
      expected: number,
      previous: Head,
      event: AcceptedEvent,
    ) => Effect.Effect<void, StoreError>;
    readonly events: (
      cursor?: number,
    ) => Stream.Stream<RelayEvent, FutureCursor | StoreError>;
  }
>()("@repo/relay/Store") {
  private static readonly make = Effect.fnUntraced(function* (
    sources: ReadonlyArray<RelaySource>,
  ) {
    const sql = yield* SqlClient.SqlClient;
    yield* initializeStore(sources).pipe(
      Effect.andThen(sql`INSERT OR IGNORE INTO relay_authority (did, origin)
              SELECT did, origin FROM relay_account`),
      sql.withTransaction,
      Effect.mapError(toStoreError),
    );

    const checkpoint = Effect.fn("RelayStore.checkpoint")(function* (
      origin: string,
    ) {
      const [row] = yield* sql`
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

      return yield* decodeCheckpoint(row);
    }, Effect.mapError(toStoreError));

    const head = Effect.fn("RelayStore.head")(function* (did: string) {
      const [row] = yield* sql`
            SELECT snapshot, needs_snapshot AS needsSnapshot,
              EXISTS (SELECT 1 FROM relay_expiry WHERE did = ${did} AND pending = 2) AS statusPending,
              EXISTS (SELECT 1 FROM relay_inactive WHERE did = ${did} AND activation IS NULL) AS inactive,
              (SELECT activation FROM relay_inactive WHERE did = ${did}) AS activation,
              needs_snapshot = 0 AND EXISTS (SELECT 1 FROM relay_expiry WHERE did = ${did}) AS detached
            FROM relay_account WHERE did = ${did}
          `;

      if (!row) return yield* new StoreError({ reason: "MissingAccount" });

      return yield* decodeHead(row);
    }, Effect.mapError(toStoreError));

    const requireSnapshots = Effect.fn("RelayStore.requireSnapshots")(
      function* (origin: string, did?: string) {
        yield* sql`UPDATE relay_account SET needs_snapshot = 1 WHERE did IN
              (SELECT did FROM relay_authority WHERE origin = ${origin} AND (${did ?? null} IS NULL OR did = ${did ?? null}))`;

        if (did === undefined)
          yield* sql`INSERT OR REPLACE INTO relay_expiry (did, pending)
                SELECT did, 2 FROM relay_authority WHERE origin = ${origin}`;
      },
      sql.withTransaction,
      Effect.mapError(toStoreError),
    );

    const expired = (origin: string) =>
      sql`SELECT did FROM relay_expiry JOIN relay_authority USING (did)
            WHERE origin = ${origin} AND pending > 0`.pipe(
        Effect.flatMap(decodeExpired),
        Effect.map(Arr.map((row) => row.did)),
        Effect.mapError(toStoreError),
        Effect.withSpan("RelayStore.expired"),
      );

    // Consume the snapshot request only if it still describes this head.
    const transition = (
      { origin, did }: RelaySource,
      previous: Head,
      pending: 0 | 2,
    ) =>
      sql`UPDATE relay_expiry SET pending = ${pending}
              WHERE did = ${did} AND pending = 1
                AND (SELECT snapshot FROM relay_account WHERE did = ${did}) IS ${previous.snapshot}
                AND (SELECT activation FROM relay_inactive WHERE did = ${did}) IS ${previous.activation}
                AND NOT EXISTS (SELECT 1 FROM relay_inactive WHERE did = ${did} AND activation IS NULL)
                AND EXISTS
                (SELECT 1 FROM relay_authority WHERE did = ${did} AND origin = ${origin})
              RETURNING did`;

    const recheckStatus = (source: RelaySource, previous: Head) =>
      transition(source, previous, 2).pipe(
        Effect.asVoid,
        Effect.mapError(toStoreError),
        Effect.withSpan("RelayStore.recheckStatus"),
      );

    const reconcile = Effect.fn("RelayStore.reconcile")(
      function* (
        source: RelaySource,
        previous: Head,
        snapshot: Head["snapshot"],
        body: Checkpoint["body"],
      ) {
        const { origin, did } = source;
        const updated = yield* transition(source, previous, 0);

        if (!updated.length) return;

        yield* sql`UPDATE relay_account SET snapshot = ${snapshot}, needs_snapshot = 0 WHERE did = ${did}`;

        yield* sql`DELETE FROM relay_inactive WHERE did = ${did}`;

        if (body)
          yield* sql`INSERT INTO relay_event (origin, endpoint, upstream_seq, body)
                VALUES (${origin}, ${endpoint}, NULL, ${body})`;
      },
      sql.withTransaction,
      Effect.mapError(toStoreError),
    );

    const pendingReset = Effect.fn("RelayStore.pendingReset")(function* (
      origin: string,
      seq: number,
    ) {
      const [saved] = yield* sql`SELECT body FROM relay_reset
            WHERE origin = ${origin} AND endpoint = ${endpoint} AND seq = ${seq}`.pipe(
        Effect.flatMap(decodeResets),
      );

      return Option.fromNullishOr(saved?.body);
    }, Effect.mapError(toStoreError));

    const rememberReset = (origin: string, seq: number, body: Uint8Array) =>
      sql`INSERT INTO relay_reset (origin, endpoint, seq, body)
            VALUES (${origin}, ${endpoint}, ${seq}, ${body})`.pipe(
        Effect.asVoid,
        Effect.mapError(toStoreError),
        Effect.withSpan("RelayStore.rememberReset"),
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

      yield* sql`DELETE FROM relay_reset
            WHERE origin = ${origin} AND endpoint = ${endpoint} AND seq <= ${cursor}`;

      return undefined;
    });

    const activeOrigin = Effect.fn("RelayStore.activeOrigin")(function* (
      did: string,
    ) {
      const [row] =
        yield* sql`SELECT origin FROM relay_authority WHERE did = ${did}`.pipe(
          Effect.flatMap(decodeOrigins),
        );

      if (!row) return yield* new StoreError({ reason: "MissingAccount" });

      return row.origin;
    }, Effect.mapError(toStoreError));

    const refresh = Effect.fn("RelayStore.refresh")(
      function* (
        origin: string,
        source: RelaySource,
        boundary?: UpstreamBoundary | "pendingStatus",
      ) {
        if (
          boundary === "pendingStatus" &&
          !(yield* head(source.did)).statusPending
        )
          return yield* new StoreError({ reason: "CheckpointChanged" });

        const changed =
          yield* sql`UPDATE relay_authority SET origin = ${source.origin}
              WHERE did = ${source.did} AND origin = ${origin} RETURNING did`;

        if (!changed.length)
          return yield* new StoreError({ reason: "AccountMoved" });

        if (source.origin !== origin) {
          yield* sql`INSERT INTO relay_provider (origin, endpoint) VALUES (${source.origin}, ${endpoint})
                ON CONFLICT (origin, endpoint) DO NOTHING`;

          // A peer may have passed a write before the DID moved. Check
          // hosting status first if the previous host deactivated it.
          yield* sql`INSERT OR REPLACE INTO relay_expiry (did, pending)
                VALUES (${source.did}, CASE WHEN EXISTS
                  (SELECT 1 FROM relay_inactive WHERE did = ${source.did}) THEN 2 ELSE 1 END)`;
        }

        if (boundary && boundary !== "pendingStatus") {
          yield* advance(origin, boundary.expected, boundary.cursor);
          yield* sql`INSERT INTO relay_identity (origin, endpoint, seq, body)
                VALUES (${origin}, ${endpoint}, ${boundary.cursor}, ${boundary.body})
                ON CONFLICT (origin, endpoint) DO UPDATE SET seq = excluded.seq, body = excluded.body`;
        }

        return undefined;
      },
      sql.withTransaction,
      Effect.mapError(toStoreError),
    );

    const account = Effect.fn("RelayStore.account")(
      function* (
        { origin, did }: RelaySource,
        boundary: AccountBoundary,
        active: boolean,
      ) {
        if (boundary.cursor === null) {
          // Discard a lookup superseded by a live status or a move.
          const claimed = yield* sql`UPDATE relay_expiry SET pending = 1
                WHERE did = ${did} AND pending = 2 AND EXISTS
                (SELECT 1 FROM relay_authority WHERE did = ${did} AND origin = ${origin})
                RETURNING did`;

          if (!claimed.length) return undefined;

          const saved = yield* head(did);

          if (active === !saved.inactive) {
            if (!active)
              yield* sql`DELETE FROM relay_expiry WHERE did = ${did}`;

            return undefined;
          }
        } else {
          yield* advance(origin, boundary.expected, boundary.cursor);

          if ((yield* activeOrigin(did)) !== origin)
            return yield* new StoreError({ reason: "AccountMoved" });

          yield* sql`UPDATE relay_expiry SET pending = 1 WHERE did = ${did} AND pending = 2`;
        }

        if (active) {
          const changed =
            yield* sql`UPDATE relay_inactive SET activation = ${boundary.cursor ?? 0}
                WHERE did = ${did} RETURNING did`;

          if (changed.length)
            yield* sql`INSERT OR REPLACE INTO relay_expiry (did, pending) VALUES (${did}, 1)`;
        } else {
          yield* sql`INSERT OR REPLACE INTO relay_inactive (did) VALUES (${did})`;
          yield* sql`DELETE FROM relay_expiry WHERE did = ${did}`;
          yield* requireSnapshots(origin, did);
        }

        yield* sql`INSERT INTO relay_event (origin, endpoint, upstream_seq, body, upstream_body)
              VALUES (${origin}, ${endpoint}, ${boundary.cursor}, ${boundary.body},
                ${boundary.cursor === null ? null : (boundary.upstreamBody ?? null)})`;

        return undefined;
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

        // Expiry can mark the account for recovery without moving the cursor.
        const updated = yield* sql`
              UPDATE relay_account SET snapshot = ${event.snapshot}, needs_snapshot = 0
              WHERE did = ${did} AND snapshot IS ${previous.snapshot}
                AND needs_snapshot = ${previous.needsSnapshot}
                AND EXISTS (SELECT 1 FROM relay_expiry WHERE did = ${did} AND pending = 2) = ${previous.statusPending}
                AND (SELECT activation FROM relay_inactive WHERE did = ${did}) IS ${previous.activation}
                AND NOT EXISTS (SELECT 1 FROM relay_inactive WHERE did = ${did} AND activation IS NULL)
                AND EXISTS (SELECT 1 FROM relay_authority WHERE did = ${did} AND origin = ${origin})
              RETURNING did
            `;

        if (updated.length === 0)
          return yield* new StoreError({ reason: "CheckpointChanged" });

        yield* sql`DELETE FROM relay_expiry WHERE did = ${did}`;
        yield* sql`DELETE FROM relay_inactive WHERE did = ${did}`;
        yield* sql`INSERT INTO relay_event (origin, endpoint, upstream_seq, body, upstream_body)
              VALUES (${origin}, ${endpoint}, ${event.cursor}, ${event.body}, ${event.upstreamBody ?? null})`;

        return undefined;
      },
      sql.withTransaction,
      Effect.mapError(toStoreError),
    );

    const next = Effect.fn("RelayStore.next")(function* (after: number) {
      while (true) {
        const [row] = yield* sql`
              SELECT seq, body FROM relay_event WHERE seq > ${after} ORDER BY seq LIMIT 1
            `.pipe(Effect.flatMap(decodeEventRows));

        if (row !== undefined) {
          const event = yield* decodeEvent(row.body);

          if ("repo" in event)
            return {
              _tag: "#commit" as const,
              payload: { ...event, seq: row.seq },
            };

          if ("active" in event)
            return {
              _tag: "#account" as const,
              payload: { ...event, seq: row.seq },
            };

          return {
            _tag: "#sync" as const,
            payload: { ...event, seq: row.seq },
          };
        }

        yield* Effect.sleep("100 millis");
      }
    }, Effect.mapError(toStoreError));

    const events = (cursor?: number) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const [{ seq: tip }] =
            yield* sql`SELECT COALESCE(MAX(seq), 0) AS seq FROM relay_event`.pipe(
              Effect.flatMap(decodeEventTip),
              Effect.mapError(toStoreError),
            );

          if (cursor !== undefined && cursor > tip)
            return yield* new FutureCursor();

          const after = cursor === undefined ? tip : Math.max(0, cursor - 1);

          return Stream.unfold(after, (seq) =>
            next(seq).pipe(
              Effect.map((event) => [event, event.payload.seq] as const),
            ),
          );
        }),
      );

    return RelayStore.of({
      activeOrigin,
      refresh,
      pendingReset,
      rememberReset,
      checkpoint,
      head,
      requireSnapshots,
      expired,
      recheckStatus,
      reconcile,
      account,
      append,
      events,
    });
  });

  /** Open or migrate the Relay database with the same account bindings. */
  static readonly layer = (sources: ReadonlyArray<RelaySource>) =>
    Layer.effect(this, this.make(sources));
}
