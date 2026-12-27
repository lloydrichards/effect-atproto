import { Syntax } from "@effect-atproto/core";
import { TimelinePost } from "@repo/domain/Timeline";
import { Array as Arr, Context, Data, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

class StoreError extends Data.TaggedError("AppViewStoreError")<{
  readonly reason:
    | "CheckpointChanged"
    | "MissingCheckpoint"
    | "OriginMismatch"
    | "StorageFailure";
  readonly cause?: unknown;
}> {}

const isStoreError = Schema.is(Schema.instanceOf(StoreError));

const toStoreError = (cause: unknown) =>
  isStoreError(cause)
    ? cause
    : new StoreError({ reason: "StorageFailure", cause });

/** An invalid continuation token for the public timeline. */
class InvalidCursor extends Data.TaggedError("InvalidTimelineCursor")<{
  readonly cause: Schema.SchemaError;
}> {}

const Cursor = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(
    Schema.fromJsonString(
      Schema.Tuple([
        Schema.Int,
        Schema.String.check(Schema.isPattern(/^[0-9]*$/)),
        Syntax.AtUri,
      ]),
    ),
  ),
);

const decodeCursor = Schema.decodeEffect(Cursor);
const encodeCursor = Schema.encodeEffect(Cursor);

interface TimelinePage {
  readonly posts: ReadonlyArray<TimelinePost>;
  readonly cursor?: string;
}

const CheckpointRow = Schema.Struct({
  seq: Schema.Int,
  commitCid: Schema.NullOr(Schema.String),
  boundary: Schema.NullOr(Schema.Uint8Array),
});

const decodeOrigins = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ relay_origin: Schema.String })),
);

const decodeTimeline = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...TimelinePost.fields,
      created_at_ms: Schema.Int,
      fraction: Schema.String.check(Schema.isPattern(/^[0-9]*$/)),
    }),
  ),
);

const decodeCheckpoint = Schema.decodeUnknownEffect(CheckpointRow);

type Checkpoint = Omit<typeof CheckpointRow.Type, "boundary"> & {
  readonly boundary?: Uint8Array;
};

type Projection =
  | { readonly did: string; readonly active: boolean }
  | {
      readonly did: string;
      readonly posts: ReadonlyArray<TimelinePost>;
      readonly deleted?: ReadonlyArray<string>;
    };

/**
 * Store a Relay checkpoint and its timeline projection in the same database.
 */
export class AppViewStore extends Context.Service<
  AppViewStore,
  {
    readonly checkpoint: Effect.Effect<Checkpoint, StoreError>;
    readonly apply: (
      expected: number,
      next: Checkpoint,
      projection: Projection,
    ) => Effect.Effect<void, StoreError>;
    readonly timeline: (
      limit: number,
      cursor?: string,
    ) => Effect.Effect<TimelinePage, StoreError | InvalidCursor>;
  }
>()("@repo/appview/Store") {
  private static readonly make = Effect.fnUntraced(function* (origin: string) {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`CREATE TABLE IF NOT EXISTS appview_checkpoint (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          relay_origin TEXT NOT NULL,
          seq INTEGER NOT NULL DEFAULT 0,
          commit_cid TEXT,
          boundary BLOB
        ) STRICT`;

    const [boundary] =
      yield* sql`SELECT 1 FROM pragma_table_info('appview_checkpoint')
          WHERE name = 'boundary'`;

    if (!boundary)
      yield* sql`ALTER TABLE appview_checkpoint ADD COLUMN boundary BLOB`;

    yield* sql`CREATE TABLE IF NOT EXISTS appview_hidden (
          did TEXT PRIMARY KEY,
          pending INTEGER NOT NULL
        ) STRICT`;

    yield* sql`INSERT INTO appview_checkpoint (id, relay_origin)
          VALUES (1, ${origin}) ON CONFLICT (id) DO NOTHING`;

    const [saved] = yield* sql`
          SELECT relay_origin FROM appview_checkpoint WHERE id = 1
        `.pipe(Effect.flatMap(decodeOrigins), Effect.mapError(toStoreError));

    if (saved?.relay_origin !== origin)
      return yield* new StoreError({ reason: "OriginMismatch" });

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

    const checkpoint = Effect.gen(function* () {
      const [row] = yield* sql`
            SELECT seq, commit_cid AS commitCid, boundary FROM appview_checkpoint WHERE id = 1
          `;

      if (row === undefined)
        return yield* new StoreError({ reason: "MissingCheckpoint" });

      const {
        seq,
        commitCid,
        boundary: rowBoundary,
      } = yield* decodeCheckpoint(row);

      return rowBoundary === null
        ? { seq, commitCid }
        : { seq, commitCid, boundary: rowBoundary };
    }).pipe(
      Effect.mapError(toStoreError),
      Effect.withSpan("AppViewStore.checkpoint"),
    );

    const apply = Effect.fn("AppViewStore.apply")(
      function* (expected: number, next: Checkpoint, projection: Projection) {
        const updated = yield* sql`
              UPDATE appview_checkpoint SET seq = ${next.seq}, commit_cid = ${next.commitCid}, boundary = ${next.boundary ?? null}
              WHERE id = 1 AND seq = ${expected} AND seq < ${next.seq} RETURNING seq
            `;

        if (updated.length === 0)
          return yield* new StoreError({ reason: "CheckpointChanged" });

        const { did } = projection;

        if ("active" in projection) {
          // An active status alone cannot prove that the old posts are current.
          if (projection.active)
            yield* sql`UPDATE appview_hidden SET pending = 1 WHERE did = ${did}`;
          else
            yield* sql`INSERT INTO appview_hidden (did, pending) VALUES (${did}, 0)
                  ON CONFLICT (did) DO UPDATE SET pending = 0`;

          return undefined;
        }

        yield* sql`DELETE FROM appview_hidden WHERE did = ${did} AND pending = 1`;

        yield* Effect.forEach(
          projection.deleted ?? [],
          (uri) => sql`DELETE FROM appview_post WHERE uri = ${uri}`,
          { discard: true },
        );

        return yield* Effect.forEach(
          projection.posts,
          (post) => sql`
                INSERT INTO appview_post (uri, cid, author, text, created_at, created_at_ms)
                VALUES (${post.uri}, ${post.cid}, ${post.author}, ${post.text}, ${post.createdAt}, ${Date.parse(post.createdAt)})
                ON CONFLICT (uri) DO UPDATE SET
                  cid = excluded.cid,
                  author = excluded.author,
                  text = excluded.text,
                  created_at = excluded.created_at,
                  created_at_ms = excluded.created_at_ms
              `,
          { discard: true },
        );
      },
      sql.withTransaction,
      Effect.mapError(toStoreError),
    );

    const timeline = Effect.fn("AppViewStore.timeline")(function* (
      limit: number,
      cursor?: string,
    ) {
      const after = yield* cursor === undefined
        ? Effect.undefined
        : decodeCursor(cursor).pipe(
            Effect.mapError((cause) => new InvalidCursor({ cause })),
          );

      const bound =
        after === undefined
          ? sql``
          : sql`WHERE created_at_ms < ${after[0]}
                OR (created_at_ms = ${after[0]} AND (
                  fraction < ${after[1]} OR (fraction = ${after[1]} AND uri > ${after[2]})
                ))`;

      const results = yield* sql`
            WITH ranked AS (
              SELECT *, CASE WHEN substr(created_at, 20, 1) = '.' THEN
                rtrim(substr(created_at, 21, length(created_at) - 20 -
                  CASE WHEN substr(created_at, -1) = 'Z' THEN 1 ELSE 6 END), '0')
              ELSE '' END AS fraction FROM appview_post
              WHERE NOT EXISTS (SELECT 1 FROM appview_hidden WHERE did = appview_post.author)
            )
            SELECT uri, cid, author, text, created_at AS createdAt, created_at_ms, fraction
            FROM ranked ${bound}
            ORDER BY created_at_ms DESC, fraction DESC, uri ASC LIMIT ${limit + 1}
          `.pipe(Effect.mapError(toStoreError));

      const rows = yield* decodeTimeline(Arr.take(results, limit)).pipe(
        Effect.mapError(toStoreError),
      );

      const posts = Arr.map(rows, ({ uri, cid, author, text, createdAt }) => ({
        uri,
        cid,
        author,
        text,
        createdAt,
      }));

      const last = rows[limit - 1];

      if (last === undefined || results.length <= limit) return { posts };

      const next = yield* encodeCursor([
        last.created_at_ms,
        last.fraction,
        last.uri,
      ]).pipe(Effect.mapError(toStoreError));

      return { posts, cursor: next };
    });

    return AppViewStore.of({ checkpoint, apply, timeline });
  });

  /**
   * Open an index bound to one Relay origin.
   */
  static readonly layer = (origin: string) =>
    Layer.effect(this, this.make(origin));
}
