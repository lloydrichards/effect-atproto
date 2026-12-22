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
import {
  Array as Arr,
  Effect,
  Equal,
  Layer,
  Predicate,
  Record,
  Schedule,
  Schema,
  Stream,
} from "effect";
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

const follow = Effect.fn("Relay.follow")(function* (
  configured: Arr.NonEmptyReadonlyArray<RelaySource>,
) {
  const { origin } = configured[0];
  const store = yield* RelayStore;
  const client = yield* XrpcClient;

  const attempt = Effect.gen(function* () {
    const sources = yield* Effect.forEach(configured, resolveSource);

    const accounts = new Map(
      Arr.map(sources, (source) => [source.did, source] as const),
    );

    const checkpoint = yield* store.checkpoint(origin);
    let cursor = checkpoint.cursor;
    let lastSeen = cursor;
    let firstCommit = true;
    const recoveries = new Map<string, SignedRepo.RecoveredSnapshot>();

    yield* client
      .subscribe(subscribeRepos, {
        origin,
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
                if (message.payload.name === "OutdatedCursor") {
                  // One DID can catch up before the others on a shared stream.
                  yield* store.requireSnapshots(origin);
                  recoveries.clear();
                }

                return;
              }

              const event = message.payload;
              const source = accounts.get(event.repo);

              if (!source)
                return yield* new RejectedCommit({
                  message:
                    "The update belongs to an unconfigured upstream account.",
                });

              const boundary = firstCommit && event.seq === checkpoint.cursor;
              firstCommit = false;

              const upstreamBody = yield* encodeEvent(event);

              // A reconnect can replay the original upstream event at the cursor,
              // even when the Relay published a recovered transition there.
              if (
                boundary &&
                checkpoint.body &&
                Equal.equals(checkpoint.body, upstreamBody)
              )
                return;

              if (event.seq <= lastSeen)
                return yield* new RejectedCommit({
                  message: "The upstream sequence repeated or moved backwards.",
                });

              lastSeen = event.seq;

              const head = yield* store.head(source.did);
              let recovery = recoveries.get(source.did);

              let snapshot =
                head.needsSnapshot || recovery !== undefined
                  ? null
                  : yield* verifyCommit(source, head.snapshot, event).pipe(
                      Effect.catchIf(isGap, () => Effect.succeed(null)),
                    );

              let body = upstreamBody;

              if (snapshot === null) {
                if (recovery === undefined || recovery.diff.rev < event.rev)
                  recovery = yield* backfill(source, head.snapshot);

                // The export can be ahead of a queued event. Wait for its
                // signed head to appear on this upstream stream before saving a cursor.
                if (recovery.diff.rev > event.rev) {
                  recoveries.set(source.did, recovery);

                  return;
                }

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

              yield* store.append(source, cursor, head, {
                cursor: event.seq,
                snapshot,
                body,
                upstreamBody: body === upstreamBody ? undefined : upstreamBody,
              });

              cursor = event.seq;
              recoveries.delete(source.did);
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
      ).pipe(Effect.annotateLogs({ origin })),
    ),
  );
});

/** Start one scoped worker per upstream so disconnects stay independent. */
export const ingestion = (sources: ReadonlyArray<RelaySource>) =>
  Layer.effectDiscard(
    Effect.forEach(
      Record.values(Arr.groupBy(sources, (source) => source.origin)),
      (accounts) => Effect.forkScoped(follow(accounts)),
      {
        discard: true,
      },
    ),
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
