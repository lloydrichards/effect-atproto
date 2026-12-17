/**
 * Runs one independently resumable subscription per PDS and serves the sequenced Relay stream.
 */
import { encode } from "@atproto/lex-cbor";
import {
  XrpcClient,
  XrpcGroup,
  XrpcServer,
  XrpcSubscriptionError,
} from "@repo/atproto";
import { subscribeRepos } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Effect,
  Layer,
  Predicate,
  Schedule,
  Stream,
} from "effect";
import { RelayStore } from "./Store.js";
import { RejectedCommit, verifyCommit, type RelaySource } from "./Verify.js";

const follow = Effect.fn("Relay.follow")(function* (source: RelaySource) {
  const store = yield* RelayStore;
  const client = yield* XrpcClient;

  const attempt = Effect.gen(function* () {
    let checkpoint = yield* store.checkpoint(source.origin);
    let firstCommit = true;

    yield* client
      .subscribe(subscribeRepos, {
        origin: source.origin,
        params: { cursor: checkpoint.cursor },
      })
      .pipe(
        Stream.runForEach(
          Effect.fn("Relay.ingest")(function* (message) {
            if (Predicate.isTagged(message, "#info")) {
              if (message.payload.name === "OutdatedCursor") {
                return yield* new RejectedCommit({
                  message:
                    "The upstream no longer retains the requested cursor.",
                });
              }

              return;
            }

            const event = message.payload;
            const boundary = firstCommit && event.seq === checkpoint.cursor;
            firstCommit = false;

            const body = yield* Effect.try({
              try: () =>
                encode({
                  ...event,
                  ops: Arr.fromIterable(event.ops),
                  blobs: Arr.fromIterable(event.blobs),
                }),
              catch: (cause) =>
                new RejectedCommit({
                  message: "Could not encode the repo event.",
                  cause,
                }),
            });

            // A reconnect can replay the already committed boundary once.
            if (
              boundary &&
              checkpoint.body &&
              Buffer.from(checkpoint.body).equals(body)
            )
              return;

            if (event.seq <= checkpoint.cursor)
              return yield* new RejectedCommit({
                message: "The upstream sequence repeated or moved backwards.",
              });

            const snapshot = yield* verifyCommit(
              source,
              checkpoint.snapshot,
              event,
            );

            yield* store.append(source.origin, checkpoint.cursor, {
              cursor: event.seq,
              snapshot,
              body,
            });
            checkpoint = { cursor: event.seq, snapshot, body };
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
          Predicate.isTagged(failure.reason, "Read") ||
          (Predicate.isTagged(failure.reason, "Remote") &&
            failure.reason.error.code === "InternalServerError")),
    }),
    Effect.catch((failure) =>
      Effect.logError(
        "Relay upstream stopped at its last verified cursor",
        failure,
      ).pipe(Effect.annotateLogs({ origin: source.origin })),
    ),
  );
});

/** Start one scoped worker per upstream so disconnects stay independent. */
export const ingestion = (sources: ReadonlyArray<RelaySource>) =>
  Layer.effectDiscard(
    Effect.forEach(sources, (source) => Effect.forkScoped(follow(source)), {
      discard: true,
    }),
  );

const RepoStream = XrpcGroup.make("relay", subscribeRepos);

const Handlers = XrpcServer.handlers(RepoStream, (builder) =>
  builder.handle(subscribeRepos, ({ params }) =>
    Stream.unwrap(
      Effect.map(RelayStore, (store) =>
        store.events(params.cursor).pipe(
          Stream.map((payload) => ({ _tag: "#commit" as const, payload })),
          Stream.catchTags({
            RelayFutureCursor: () =>
              Stream.fail(XrpcServer.error("FutureCursor")),
            RelayStoreError: () =>
              Stream.fail(XrpcServer.error("InternalServerError")),
          }),
        ),
      ),
    ),
  ),
);

/** Mount the anonymous repo stream backed by the Relay's committed event log. */
export const RelayRoutes = XrpcServer.layer(RepoStream).pipe(
  Layer.provide(Handlers),
);
