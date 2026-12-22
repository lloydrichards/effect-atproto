import { LexCbor, XrpcClient, XrpcGroup, XrpcServer } from "effect-atproto";
import { followSubscription } from "../../../infra/Subscription.js";
import { PostTraceSpan } from "@repo/domain/PostTrace";
import {
  traceCommitFrame,
  withCommitConsumer,
} from "../../../infra/PostTraceContext.js";
import { Account, subscribeRepos, SyncEvent } from "@repo/domain/RepoStream";
import { getTimeline } from "@repo/domain/Timeline";
import { Effect, Equal, Layer, Predicate, Schema, Stream } from "effect";
import { InvalidCommit, projectPosts } from "./Projection.js";
import { AppViewStore } from "./Store.js";

const encodeBoundary = Schema.encodeEffect(
  LexCbor.from(Schema.Union([Account, SyncEvent])),
);

const follow = Effect.fn("AppView.follow")(function* (origin: string) {
  const store = yield* AppViewStore;
  const client = yield* XrpcClient;

  const attempt = Effect.gen(function* () {
    const checkpoint = yield* store.checkpoint;
    let cursor = checkpoint.seq;
    let needsBoundary = cursor > 0;

    if (needsBoundary && checkpoint.commitCid === null && !checkpoint.boundary)
      return yield* new InvalidCommit({
        message:
          "The saved Relay checkpoint has no replay boundary. Start with a fresh index database.",
      });

    return yield* client
      .subscribe(subscribeRepos, {
        origin,
        params: { cursor },
        traceFrame: traceCommitFrame("relay", "AppView.receiveCommit"),
      })
      .pipe(
        Stream.runForEach((message) => {
          const process = Effect.gen(function* () {
            if (Predicate.isTagged(message, "#info")) {
              if (message.payload.name === "OutdatedCursor")
                return yield* new InvalidCommit({
                  message: "The Relay no longer retains the requested cursor.",
                });

              return undefined;
            }

            const { seq } = message.payload;

            const next = Predicate.isTagged(message, "#commit")
              ? { seq, commitCid: message.payload.commit.toString() }
              : {
                  seq,
                  commitCid: null,
                  boundary: yield* encodeBoundary(message.payload),
                };

            if (needsBoundary) {
              const matches =
                next.commitCid === null
                  ? checkpoint.boundary &&
                    Equal.equals(checkpoint.boundary, next.boundary)
                  : next.commitCid === checkpoint.commitCid;

              if (seq !== cursor || !matches)
                return yield* new InvalidCommit({
                  message:
                    "The Relay no longer matches the saved event checkpoint.",
                });

              needsBoundary = false;

              return undefined;
            }

            if (seq <= cursor)
              return yield* new InvalidCommit({
                message: "The Relay sequence repeated or moved backwards.",
              });

            if (Predicate.isTagged(message, "#commit")) {
              const changes = yield* projectPosts(message.payload);
              yield* store.apply(cursor, next, {
                did: message.payload.repo,
                ...changes,
              });
            } else if (Predicate.isTagged(message, "#account")) {
              yield* store.apply(cursor, next, message.payload);
            } else {
              // The Relay only forwards a signed reset for a verified, unchanged head.
              yield* store.apply(cursor, next, {
                did: message.payload.did,
                posts: [],
              });
            }

            cursor = seq;

            return undefined;
          });

          return !Predicate.isTagged(message, "#commit")
            ? process
            : process.pipe(
                withCommitConsumer(
                  message.payload.commit.toString(),
                  "relay",
                  PostTraceSpan.appview,
                ),
              );
        }),
      );
  });

  // Keep following transient disconnects until the subscription scope closes.
  const reconnect = (failure: Effect.Error<typeof attempt>) =>
    Predicate.isTagged(failure, "XrpcSubscriptionError") &&
    (Predicate.isTagged(failure.reason, "Open") ||
      Predicate.isTagged(failure.reason, "Closed") ||
      Predicate.isTagged(failure.reason, "Read"));

  yield* attempt.pipe(
    followSubscription(origin, reconnect),
    Effect.catch((failure) =>
      Effect.logError(
        "AppView ingestion stopped at its last indexed cursor",
        failure,
      ).pipe(Effect.annotateLogs({ origin })),
    ),
  );
});

/**
 * Follow the Relay in a scoped worker and resume from the last indexed event.
 */
export const ingestion = (origin: string) =>
  Layer.effectDiscard(Effect.forkScoped(follow(origin)));

const Timeline = XrpcGroup.make("timeline", getTimeline);

const Handlers = XrpcServer.handlers(Timeline, (builder) =>
  builder.handle(
    getTimeline,
    Effect.fn("AppView.getTimeline")(function* ({ params }) {
      const store = yield* AppViewStore;

      return yield* store
        .timeline(params.limit, params.cursor)
        .pipe(
          Effect.mapError((cause) =>
            XrpcServer.error(
              Predicate.isTagged(cause, "InvalidTimelineCursor")
                ? "InvalidCursor"
                : "InternalServerError",
            ),
          ),
        );
    }),
    { errorStatus: { InvalidCursor: 400, InternalServerError: 500 } },
  ),
);

/**
 * Serve the public timeline from the committed index.
 */
export const AppViewRoutes = XrpcServer.layer(Timeline).pipe(
  Layer.provide(Handlers),
);
