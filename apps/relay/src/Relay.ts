/**
 * Runs one independently resumable subscription per PDS and serves the sequenced Relay stream.
 */
import {
  Identity,
  LexCbor,
  SignedRepo,
  XrpcClient,
  XrpcGroup,
  XrpcServer,
  XrpcRemoteError,
  XrpcTransportError,
  XrpcSubscriptionError,
  type Xrpc,
} from "effect-atproto";
import { PostTraceSpan } from "@repo/domain/PostTrace";
import {
  rememberCommitSpan,
  traceCommitFrame,
  withCommitConsumer,
} from "../../../infra/PostTraceContext.js";
import { Commit, subscribeRepos } from "@repo/domain/RepoStream";
import { Effect, Layer, Predicate, Schedule, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { backfill } from "./Recovery.js";
import { RelayStore } from "./Store.js";
import {
  RejectedCommit,
  resolveSource,
  verifyCommit,
  type RelaySource,
} from "./Verify.js";

const encodeCommit = Schema.encodeEffect(LexCbor.from(Commit));

const encodeEvent = (event: Commit) =>
  encodeCommit(event).pipe(
    Effect.mapError(
      (cause) =>
        new RejectedCommit({
          message: "Could not encode the repo event.",
          cause,
        }),
    ),
  );

const isGap = (failure: RejectedCommit) =>
  failure.cause instanceof SignedRepo.RepositoryError &&
  failure.cause.reason === "continuity";

const follow = Effect.fn("Relay.follow")(function* (configured: RelaySource) {
  const store = yield* RelayStore;
  const client = yield* XrpcClient;

  const attempt = Effect.gen(function* () {
    const source = yield* resolveSource(configured);
    let checkpoint = yield* store.checkpoint(source.origin);
    let lastSeen = checkpoint.cursor;
    let firstCommit = true;
    let recovery: SignedRepo.RecoveredSnapshot | null | undefined;

    yield* client
      .subscribe(subscribeRepos, {
        origin: source.origin,
        params: { cursor: checkpoint.cursor },
        traceFrame: traceCommitFrame("pds", "Relay.receiveCommit"),
      })
      .pipe(
        Stream.runForEach(
          Effect.fnUntraced(
            function* (
              message: Xrpc.SubscriptionMessage<typeof subscribeRepos>,
            ) {
              if (Predicate.isTagged(message, "#info")) {
                if (message.payload.name === "OutdatedCursor")
                  recovery ??= null;

                return;
              }

              const event = message.payload;

              if (event.repo !== source.did)
                return yield* new RejectedCommit({
                  message:
                    "The update belongs to a different upstream account.",
                });

              const boundary = firstCommit && event.seq === checkpoint.cursor;
              firstCommit = false;

              const upstreamBody = yield* encodeEvent(event);

              // A reconnect can replay the original upstream event at the cursor,
              // even when the Relay published a recovered transition there.
              if (
                boundary &&
                checkpoint.body &&
                Buffer.from(checkpoint.body).equals(upstreamBody)
              )
                return;

              if (event.seq <= lastSeen)
                return yield* new RejectedCommit({
                  message: "The upstream sequence repeated or moved backwards.",
                });

              lastSeen = event.seq;

              let snapshot =
                recovery !== undefined
                  ? null
                  : yield* verifyCommit(
                      source,
                      checkpoint.snapshot,
                      event,
                    ).pipe(Effect.catchIf(isGap, () => Effect.succeed(null)));

              let body = upstreamBody;

              if (snapshot === null) {
                if (
                  Predicate.isNullish(recovery) ||
                  recovery.diff.rev < event.rev
                )
                  recovery = yield* backfill(source, checkpoint.snapshot);

                // The export can be ahead of a queued event. Wait for its
                // signed head to appear on this upstream stream before saving a cursor.
                if (recovery.diff.rev > event.rev) return;

                if (
                  recovery.diff.rev !== event.rev ||
                  !recovery.diff.commit.equals(event.commit)
                )
                  return yield* new RejectedCommit({
                    message:
                      "The recovery snapshot does not match the upstream commit.",
                  });

                snapshot = recovery.snapshot;
                body = yield* encodeEvent({
                  ...recovery.diff,
                  seq: event.seq,
                  time: event.time,
                  rebase: false,
                  tooBig: false,
                  blobs: [],
                });
              }

              const ingestSpan = yield* Effect.option(Effect.currentSpan);

              yield* rememberCommitSpan(
                event.commit.toString(),
                "relay",
                ingestSpan,
              );

              yield* store.append(source.origin, checkpoint.cursor, {
                cursor: event.seq,
                snapshot,
                body,
                upstreamBody: body === upstreamBody ? undefined : upstreamBody,
              });

              checkpoint = { cursor: event.seq, snapshot, body: upstreamBody };
              recovery = undefined;
            },
            (process, message) =>
              Predicate.isTagged(message, "#info")
                ? process
                : process.pipe(
                    withCommitConsumer(
                      message.payload.commit.toString(),
                      "pds",
                      PostTraceSpan.relay,
                    ),
                  ),
          ),
        ),
      );
  });

  yield* attempt.pipe(
    Effect.retry({
      schedule: Schedule.spaced("250 millis"),
      while: (failure) =>
        failure instanceof XrpcTransportError ||
        (failure instanceof XrpcRemoteError && failure.status >= 500) ||
        (failure instanceof Identity.ResolutionError &&
          (failure.reason === "transport" ||
            (failure.reason === "status" &&
              (failure.status === 429 || (failure.status ?? 0) >= 500)))) ||
        Predicate.isTagged(failure, "TimeoutError") ||
        (failure instanceof XrpcSubscriptionError &&
          (Predicate.isTagged(failure.reason, "Open") ||
            Predicate.isTagged(failure.reason, "Closed") ||
            Predicate.isTagged(failure.reason, "Read") ||
            (Predicate.isTagged(failure.reason, "Remote") &&
              failure.reason.error.code === "InternalServerError"))),
    }),
    Effect.catch((failure) =>
      Effect.logError(
        "Relay upstream stopped at its last verified cursor",
        failure,
      ).pipe(Effect.annotateLogs({ origin: configured.origin })),
    ),
  );
});

/** Start one scoped worker per upstream so disconnects stay independent. */
export const ingestion = (sources: ReadonlyArray<RelaySource>) =>
  Layer.effectDiscard(
    Effect.forEach(sources, (source) => Effect.forkScoped(follow(source)), {
      discard: true,
    }),
  ).pipe(
    Layer.provide([
      SignedRepo.Repository.layer,
      Identity.Resolver.layer({ allowDevelopment: true }).pipe(
        Layer.provide(FetchHttpClient.layer),
      ),
    ]),
  );

const RepoStream = XrpcGroup.make("relay", subscribeRepos);

const Handlers = XrpcServer.handlers(RepoStream, (builder) =>
  builder.handle(
    subscribeRepos,
    ({ params }) =>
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
    { traceFrame: traceCommitFrame("relay", "RelayStore.sendCommit") },
  ),
);

/** Mount the anonymous repo stream backed by the Relay's committed event log. */
export const RelayRoutes = XrpcServer.layer(RepoStream).pipe(
  Layer.provide(Handlers),
);
