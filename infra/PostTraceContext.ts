import { SqliteClient } from "@effect/sql-sqlite-bun";
import { PostTraceCommit } from "@repo/domain/PostTrace";
import type { subscribeRepos } from "@repo/domain/RepoStream";
import {
  Config,
  Context,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
  Tracer,
} from "effect";
import { SqlClient } from "effect/sql";
import type { Xrpc } from "@effect-atproto/core";

const decodeParents = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ trace_id: Schema.String, span_id: Schema.String }),
  ),
);

type Producer = "pds" | "relay";

class CommitTraceContext extends Context.Reference<{
  remember(
    commit: string,
    producer: Producer,
    span: Tracer.Span,
  ): Effect.Effect<void>;
  parent(
    commit: string,
    producer: Producer,
  ): Effect.Effect<Option.Option<Tracer.ExternalSpan>>;
}>("demo/CommitTraceContext", {
  defaultValue: () => ({
    remember: () => Effect.void,
    parent: () => Effect.succeedNone,
  }),
}) {
  static readonly make = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`CREATE TABLE IF NOT EXISTS post_trace_context (
    commit_cid TEXT NOT NULL,
    producer TEXT NOT NULL,
    trace_id TEXT NOT NULL,
    span_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (commit_cid, producer)
  )`;

    return CommitTraceContext.of({
      remember: Effect.fnUntraced(
        function* (commit, producer, span) {
          yield* sql`INSERT INTO post_trace_context (commit_cid, producer, trace_id, span_id, created_at)
          VALUES (${commit}, ${producer}, ${span.traceId}, ${span.spanId}, unixepoch())
          ON CONFLICT (commit_cid, producer) DO UPDATE SET
            trace_id = excluded.trace_id, span_id = excluded.span_id, created_at = excluded.created_at`;

          yield* sql`DELETE FROM post_trace_context WHERE created_at < unixepoch() - 300`;
        },
        (effect) => Effect.ignore(effect),
      ),
      parent: Effect.fnUntraced(
        function* (commit, producer) {
          const [row] = yield* sql`
            SELECT trace_id, span_id FROM post_trace_context
            WHERE commit_cid = ${commit} AND producer = ${producer} AND created_at >= unixepoch() - 300
          `.pipe(Effect.flatMap(decodeParents));

          return row
            ? Option.some(
                Tracer.externalSpan({
                  traceId: row.trace_id,
                  spanId: row.span_id,
                }),
              )
            : Option.none();
        },
        Effect.orElseSucceed(() => Option.none()),
      ),
    });
  });

  static readonly layer = Layer.effect(this, this.make);
}

/** Share commit trace context across the local demo processes when configured. */
export const postTraceContext = Layer.unwrap(
  Effect.map(
    Config.option(Config.NonEmptyString("POST_TRACE_CONTEXT_DB")),
    Option.match({
      onNone: () => Layer.empty,
      onSome: (filename) =>
        CommitTraceContext.layer.pipe(
          Layer.provide(SqliteClient.layer({ filename })),
        ),
    }),
  ),
).pipe(
  Layer.catchCause((cause) =>
    Layer.effectDiscard(
      Effect.logWarning("Could not open demo trace context store", cause),
    ),
  ),
);

/** Remember the producer span before its commit becomes readable on the stream. */
export const rememberCommitSpan = (
  commit: string,
  producer: Producer,
  span: Option.Option<Tracer.Span>,
) =>
  Option.isSome(span) && span.value.sampled
    ? Effect.flatMap(CommitTraceContext, (context) =>
        context.remember(commit, producer, span.value),
      )
    : Effect.void;

/** Trace individual repo frames that belong to a tracked commit. */
export const traceCommitFrame =
  (producer: Producer, name: string) =>
  (message: Xrpc.SubscriptionMessage<typeof subscribeRepos>) => {
    if (!Predicate.isTagged(message, "#commit")) return Effect.succeedNone;

    const commit = message.payload.commit.toString();

    return Effect.flatMap(CommitTraceContext, (context) =>
      context.parent(commit, producer),
    ).pipe(
      Effect.map(
        Option.map((parent) => ({
          name,
          parent,
          attributes: { [PostTraceCommit]: commit },
        })),
      ),
    );
  };

/** Attach a commit consumer to its producer span, with a root span for older or untraced commits. */
export const withCommitConsumer =
  (commit: string, producer: Producer, name: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(CommitTraceContext, (context) =>
      context.parent(commit, producer),
    ).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.flatMap((parent) =>
        effect.pipe(
          Effect.withSpan(name, {
            root: true,
            kind: "consumer",
            parent,
            attributes: { [PostTraceCommit]: commit },
          }),
        ),
      ),
    );
