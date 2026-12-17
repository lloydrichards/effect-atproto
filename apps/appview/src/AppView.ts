import {
  XrpcClient,
  XrpcGroup,
  XrpcServer,
  XrpcSubscriptionError,
} from "@repo/atproto";
import { subscribeRepos } from "@repo/domain/RepoStream";
import { getTimeline } from "@repo/domain/Timeline";
import { Effect, Layer, Predicate, Schedule, Stream } from "effect";
import { InvalidCommit, projectPosts } from "./Projection.js";
import { AppViewStore } from "./Store.js";

const follow = Effect.fn("AppView.follow")(function* (origin: string) {
  const store = yield* AppViewStore;
  const client = yield* XrpcClient;

  const attempt = Effect.gen(function* () {
    let cursor = yield* store.cursor;
    let firstCommit = true;

    yield* client
      .subscribe(subscribeRepos, { origin, params: { cursor } })
      .pipe(
        Stream.runForEach(
          Effect.fn("AppView.ingest")(function* (message) {
            if (Predicate.isTagged(message, "#info")) {
              if (message.payload.name === "OutdatedCursor")
                return yield* new InvalidCommit({
                  message: "The Relay no longer retains the requested cursor.",
                });

              return;
            }

            const event = message.payload;
            const boundary = firstCommit && event.seq === cursor;
            firstCommit = false;

            // The Relay includes the event at the requested cursor.
            if (boundary) return;

            if (event.seq <= cursor)
              return yield* new InvalidCommit({
                message: "The Relay sequence repeated or moved backwards.",
              });

            const posts = yield* projectPosts(event);
            yield* store.apply(cursor, event.seq, posts);
            cursor = event.seq;
          }),
        ),
      );
  });

  yield* attempt.pipe(
    Effect.retry({
      schedule: Schedule.spaced("250 millis"),
      while: (failure) =>
        failure instanceof XrpcSubscriptionError &&
        (Predicate.isTagged(failure.reason, "Open") ||
          Predicate.isTagged(failure.reason, "Closed") ||
          Predicate.isTagged(failure.reason, "Read")),
    }),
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

      const posts = yield* store
        .timeline(params.limit)
        .pipe(Effect.mapError(() => XrpcServer.error("InternalServerError")));

      return { posts };
    }),
    { errorStatus: { InternalServerError: 500 } },
  ),
);

/**
 * Serve the public timeline from the committed index.
 */
export const AppViewRoutes = XrpcServer.layer(Timeline).pipe(
  Layer.provide(Handlers),
);
