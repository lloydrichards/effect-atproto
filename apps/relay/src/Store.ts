/**
 * Stores per-PDS checkpoints and the Relay's independently sequenced event log.
 */
import { LexCbor } from "effect-atproto";
import { Commit } from "@repo/domain/RepoStream";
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
  readonly cause: unknown;
}> {}

class FutureCursor extends Data.TaggedError("RelayFutureCursor") {}

interface Checkpoint {
  readonly cursor: number;
  readonly snapshot: Uint8Array | null;
  readonly body: Uint8Array | null;
}

interface AcceptedEvent {
  readonly cursor: number;
  readonly snapshot: Uint8Array;
  readonly body: Uint8Array;
  readonly upstreamBody?: Uint8Array | undefined;
}

const decodeCommit = Schema.decodeEffect(LexCbor.from(Commit));
const toStoreError = (cause: unknown) => new StoreError({ cause });

/** Read or advance an upstream checkpoint and replay committed Relay events. */
export class RelayStore extends Context.Service<
  RelayStore,
  {
    readonly checkpoint: (
      origin: string,
    ) => Effect.Effect<Checkpoint, StoreError>;
    readonly append: (
      origin: string,
      expected: number,
      event: AcceptedEvent,
    ) => Effect.Effect<void, StoreError>;
    readonly events: (
      cursor: number | undefined,
    ) => Stream.Stream<Commit, FutureCursor | StoreError>;
  }
>()("@repo/relay/Store") {
  /** Open the Relay state for fixed origin, account, and key bindings. */
  static readonly layer = (sources: ReadonlyArray<RelaySource>) =>
    Layer.effect(
      RelayStore,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE IF NOT EXISTS relay_source (
          origin TEXT PRIMARY KEY,
          did TEXT NOT NULL UNIQUE,
          signing_key TEXT NOT NULL,
          cursor INTEGER NOT NULL DEFAULT 0,
          snapshot BLOB
        ) STRICT`;
        yield* sql`CREATE TABLE IF NOT EXISTS relay_event (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          origin TEXT NOT NULL,
          upstream_seq INTEGER NOT NULL,
          body BLOB NOT NULL,
          upstream_body BLOB,
          UNIQUE (origin, upstream_seq)
        ) STRICT`;

        const columns = yield* sql<{
          name: string;
        }>`PRAGMA table_info(relay_event)`;

        if (!Arr.some(columns, ({ name }) => name === "upstream_body"))
          yield* sql`ALTER TABLE relay_event ADD COLUMN upstream_body BLOB`;

        yield* sql.withTransaction(
          Effect.forEach(
            sources,
            Effect.fnUntraced(function* (source) {
              const pin = source.signingKey ?? "";

              yield* sql`INSERT INTO relay_source (origin, did, signing_key)
            VALUES (${source.origin}, ${source.did}, ${pin})
            ON CONFLICT (origin) DO NOTHING`;

              const [saved] = yield* sql<{ did: string; signing_key: string }>`
            SELECT did, signing_key FROM relay_source WHERE origin = ${source.origin}
          `;

              if (saved?.did !== source.did || saved.signing_key !== pin)
                return yield* new StoreError({
                  cause: new Error(
                    "The origin is already bound to another account or key.",
                  ),
                });
            }),
            { discard: true },
          ).pipe(
            Effect.andThen(
              Effect.gen(function* () {
                const [configured] = yield* sql<{
                  count: number;
                }>`SELECT COUNT(*) AS count FROM relay_source`;

                if (configured?.count !== sources.length) {
                  return yield* new StoreError({
                    cause: new Error(
                      "The database belongs to a different set of upstreams.",
                    ),
                  });
                }
              }),
            ),
          ),
        );

        const checkpoint = Effect.fn("RelayStore.checkpoint")(function* (
          origin: string,
        ) {
          const [row] = yield* sql<Checkpoint>`
            SELECT source.cursor, source.snapshot, COALESCE(event.upstream_body, event.body) AS body
            FROM relay_source AS source
            LEFT JOIN relay_event AS event
              ON event.origin = source.origin AND event.upstream_seq = source.cursor
            WHERE source.origin = ${origin}
          `;

          if (row === undefined)
            return yield* new StoreError({
              cause: new Error("The upstream is not configured."),
            });

          return row;
        }, Effect.mapError(toStoreError));

        const append = Effect.fn("RelayStore.append")(
          function* (origin: string, expected: number, event: AcceptedEvent) {
            const updated = yield* sql<{ cursor: number }>`
            UPDATE relay_source SET cursor = ${event.cursor}, snapshot = ${event.snapshot}
            WHERE origin = ${origin} AND cursor = ${expected} RETURNING cursor
          `;

            if (updated.length === 0)
              return yield* new StoreError({
                cause: new Error(
                  "The upstream checkpoint changed during verification.",
                ),
              });
            yield* sql`INSERT INTO relay_event (origin, upstream_seq, body, upstream_body)
            VALUES (${origin}, ${event.cursor}, ${event.body}, ${event.upstreamBody ?? null})`;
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

        return RelayStore.of({ checkpoint, append, events });
      }),
    );
}
