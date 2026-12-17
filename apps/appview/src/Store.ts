import type { TimelinePost } from "@repo/domain/Timeline";
import { Context, Data, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

class StoreError extends Data.TaggedError("AppViewStoreError")<{
  readonly cause: unknown;
}> {}

const toStoreError = (cause: unknown) => new StoreError({ cause });

/**
 * Store a Relay checkpoint and its timeline projection in the same database.
 */
export class AppViewStore extends Context.Service<
  AppViewStore,
  {
    readonly cursor: Effect.Effect<number, StoreError>;
    readonly apply: (
      expected: number,
      seq: number,
      posts: ReadonlyArray<TimelinePost>,
    ) => Effect.Effect<void, StoreError>;
    readonly timeline: (
      limit: number,
    ) => Effect.Effect<ReadonlyArray<TimelinePost>, StoreError>;
  }
>()("@repo/appview/Store") {
  /**
   * Open an index bound to one Relay origin.
   */
  static readonly layer = (origin: string) =>
    Layer.effect(
      AppViewStore,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        yield* sql`CREATE TABLE IF NOT EXISTS appview_checkpoint (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          relay_origin TEXT NOT NULL,
          seq INTEGER NOT NULL DEFAULT 0
        ) STRICT`;
        yield* sql`INSERT INTO appview_checkpoint (id, relay_origin)
          VALUES (1, ${origin}) ON CONFLICT (id) DO NOTHING`;

        const [saved] = yield* sql<{ relay_origin: string }>`
          SELECT relay_origin FROM appview_checkpoint WHERE id = 1
        `;

        if (saved?.relay_origin !== origin)
          return yield* new StoreError({
            cause: new Error(
              "The index database belongs to a different Relay origin.",
            ),
          });

        yield* sql`CREATE TABLE IF NOT EXISTS appview_post (
          uri TEXT PRIMARY KEY,
          cid TEXT NOT NULL,
          author TEXT NOT NULL,
          text TEXT NOT NULL,
          created_at TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL
        ) STRICT`;
        yield* sql`CREATE INDEX IF NOT EXISTS appview_post_timeline
          ON appview_post (created_at_ms DESC, uri ASC)`;

        const cursor = Effect.gen(function* () {
          const [row] = yield* sql<{ seq: number }>`
            SELECT seq FROM appview_checkpoint WHERE id = 1
          `;

          if (row === undefined)
            return yield* new StoreError({
              cause: new Error("The Relay checkpoint is missing."),
            });

          return row.seq;
        }).pipe(Effect.mapError(toStoreError));

        const apply = Effect.fn("AppViewStore.apply")(
          function* (
            expected: number,
            seq: number,
            posts: ReadonlyArray<TimelinePost>,
          ) {
            const updated = yield* sql<{ seq: number }>`
              UPDATE appview_checkpoint SET seq = ${seq}
              WHERE id = 1 AND seq = ${expected} AND seq < ${seq} RETURNING seq
            `;

            if (updated.length === 0)
              return yield* new StoreError({
                cause: new Error(
                  "The Relay checkpoint changed during indexing.",
                ),
              });

            for (const post of posts) {
              yield* sql`INSERT INTO appview_post (uri, cid, author, text, created_at, created_at_ms)
                VALUES (${post.uri}, ${post.cid}, ${post.author}, ${post.text}, ${post.createdAt}, ${Date.parse(post.createdAt)})
                ON CONFLICT (uri) DO UPDATE SET
                  cid = excluded.cid,
                  author = excluded.author,
                  text = excluded.text,
                  created_at = excluded.created_at,
                  created_at_ms = excluded.created_at_ms
              `;
            }
          },
          sql.withTransaction,
          Effect.mapError(toStoreError),
        );

        const timeline = (limit: number) =>
          sql<TimelinePost>`
            SELECT uri, cid, author, text, created_at AS createdAt FROM appview_post
            ORDER BY created_at_ms DESC, uri ASC LIMIT ${limit}
          `.pipe(Effect.mapError(toStoreError));

        return AppViewStore.of({ cursor, apply, timeline });
      }),
    );
}
