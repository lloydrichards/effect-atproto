/**
 * Runs one independently resumable subscription per PDS and serves the sequenced Relay stream.
 */
import {
  Identity,
  LexCbor,
  SignedRepo,
  Sync,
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
  DateTime,
  Effect,
  Equal,
  Layer,
  Predicate,
  Schedule,
  Semaphore,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import {
  backfill,
  recoverExpired,
  SyncEvent,
  verifyIncrement,
  verifySync,
} from "./Recovery.js";
import { type UpstreamBoundary, RelayStore } from "./Store.js";
import {
  checkDestination,
  PendingActivation,
  RejectedCommit,
  resolveSource,
  type RelaySource,
  type ResolvedSource,
} from "./Verify.js";

// The Relay consumes identity and reset events. AppViews still receive commits.
const IdentityEvent = Sync.subscribeRepos.message["#identity"];

const upstream = {
  ...subscribeRepos,
  message: {
    ...subscribeRepos.message,
    "#identity": IdentityEvent,
    "#sync": SyncEvent,
  },
} as const;

const encodeIdentity = Schema.encodeEffect(LexCbor.from(IdentityEvent));
const encodeSync = Schema.encodeEffect(LexCbor.from(SyncEvent));
const trace = traceCommitFrame("pds", "Relay.receiveCommit");

type Message = Xrpc.SubscriptionMessage<typeof upstream>;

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

function encodeUpstream(message: Exclude<Message, { readonly _tag: "#info" }>) {
  if (Predicate.isTagged(message, "#identity"))
    return encodeIdentity(message.payload);

  if (Predicate.isTagged(message, "#sync")) return encodeSync(message.payload);

  return encodeEvent(message.payload);
}

type Routes = SubscriptionRef.SubscriptionRef<ReadonlyArray<RelaySource>>;

const move = Effect.fn("Relay.move")(function* (
  routes: Routes,
  origin: string,
  source: RelaySource,
  boundary?: UpstreamBoundary,
) {
  const store = yield* RelayStore;
  yield* checkDestination(source);

  // Publish a new routing table only after the move is durable. This also
  // interrupts the old subscription when its last account leaves.
  const reroute = SubscriptionRef.update(routes, (current) =>
    Arr.map(current, (entry) =>
      entry.did === source.did ? { ...entry, origin: source.origin } : entry,
    ),
  );

  yield* store
    .refresh(origin, source, boundary)
    .pipe(Effect.andThen(reroute), Effect.uninterruptible);
});

// A destination can announce a move after the former provider has gone silent.
const discoverMove = Effect.fn("Relay.discoverMove")(function* (
  routes: Routes,
  entry: RelaySource,
) {
  const store = yield* RelayStore;
  const origin = yield* store.activeOrigin(entry.did);
  const resolved = yield* resolveSource({ ...entry, origin });

  if (resolved.origin !== origin) yield* move(routes, origin, resolved);
});

const follow = Effect.fn("Relay.follow")(function* (
  configured: Arr.NonEmptyReadonlyArray<RelaySource>,
  routes: Routes,
) {
  const { origin } = configured[0];
  const store = yield* RelayStore;
  const client = yield* XrpcClient;

  const attempt = Effect.gen(function* () {
    const bindings = new Map(
      Arr.map(configured, (source) => [source.did, source] as const),
    );

    // Resolve only active accounts. An idle DID must not block the shared socket.
    const accounts = new Map<string, ResolvedSource>();
    const checkpoint = yield* store.checkpoint(origin);
    let cursor = checkpoint.cursor;
    let lastSeen = cursor;
    let firstEvent = true;
    let expiry = 0;
    const recoveries = new Map<string, SignedRepo.RecoveredSnapshot>();

    // Give retained frames the first chance to establish a stream boundary.
    // A quiet DID may have no frame left. Fetch outside the publication lock
    // so another account can still advance while its snapshot downloads.
    const publication = yield* Semaphore.make(1);

    const catchUp = Effect.fnUntraced(function* (did: string) {
      const binding = bindings.get(did);

      if (!binding || recoveries.has(did)) return;

      const generation = expiry;
      const source = yield* resolveSource(binding);

      if (source.origin !== origin) return;

      const head = yield* store.head(did);
      const update = yield* recoverExpired(source, head.snapshot);

      const body =
        update &&
        (yield* encodeEvent({
          ...update.diff,
          // The event reader assigns the public Relay sequence.
          seq: 1,
          time: DateTime.formatIso(yield* DateTime.now),
          rebase: false,
          tooBig: false,
          blobs: [],
        }));

      yield* publication.withPermit(
        Effect.suspend(() =>
          generation !== expiry || recoveries.has(did)
            ? Effect.void
            : store.reconcile(
                source,
                head,
                update?.snapshot ?? head.snapshot,
                body,
              ),
        ),
      );
    });

    const retryQuiet = (did: string) =>
      catchUp(did).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Relay snapshot recovery pending", did, error),
        ),
      );

    yield* store.expired(origin).pipe(
      Effect.flatMap((dids) =>
        Effect.forEach(dids, retryQuiet, { concurrency: 4, discard: true }),
      ),
      Effect.delay("1 second"),
      Effect.forever,
      Effect.forkScoped,
    );

    yield* client
      .subscribe(upstream, {
        origin,
        params: { cursor: checkpoint.cursor },
        traceFrame: (message) =>
          Predicate.isTagged(message, "#commit")
            ? trace(message)
            : Effect.undefined,
      })
      .pipe(
        Stream.runForEach(
          Effect.fnUntraced(
            function* (message: Message) {
              if (Predicate.isTagged(message, "#info")) {
                if (message.payload.name === "OutdatedCursor") {
                  // One DID can catch up before the others on a shared stream.
                  yield* store.requireSnapshots(origin);
                  expiry++;
                  recoveries.clear();
                }

                return;
              }

              const { seq } = message.payload;
              const boundary = firstEvent && seq === checkpoint.cursor;
              firstEvent = false;

              const upstreamBody = yield* encodeUpstream(message);

              // A reconnect can replay the original upstream event at the cursor,
              // even when the Relay published a recovered transition there.
              if (
                boundary &&
                checkpoint.body &&
                Equal.equals(checkpoint.body, upstreamBody)
              )
                return;

              if (seq <= lastSeen)
                return yield* new RejectedCommit({
                  message: "The upstream sequence repeated or moved backwards.",
                });

              lastSeen = seq;

              const hint = Predicate.isTagged(message, "#identity");

              const did = Predicate.isTagged(message, "#commit")
                ? message.payload.repo
                : message.payload.did;

              const binding = bindings.get(did);

              if (!binding) {
                const active = yield* SubscriptionRef.get(routes);

                for (const entry of active) {
                  if (
                    entry.did !== did ||
                    !entry.migrationOrigins?.includes(origin)
                  )
                    continue;

                  // Another worker may already have triggered a restart.
                  if (entry.origin === origin) return yield* Effect.never;

                  // An allowed host can be the next destination or a former
                  // provider. Confirm authority before a peer passes this frame.
                  // A failed hint lookup on a former host cannot authorize a
                  // move or hold up the other accounts on that provider.
                  const resolved = yield* resolveSource(entry).pipe(
                    Effect.catchIf(
                      () => hint,
                      () => Effect.undefined,
                    ),
                  );

                  if (resolved?.origin !== origin) return;

                  // An early identity hint has no repository data to replay.
                  // Keep peers moving while the destination activates.
                  if (hint) {
                    yield* move(routes, entry.origin, resolved).pipe(
                      Effect.catchTag(
                        "RelayPendingActivation",
                        () => Effect.void,
                      ),
                    );

                    return;
                  }

                  yield* move(routes, entry.origin, resolved);

                  // The new subscription must replay this frame from the
                  // existing destination checkpoint before advancing it.
                  return yield* Effect.never;
                }

                if (hint) return;

                return yield* new RejectedCommit({
                  message:
                    "The update belongs to an unconfigured upstream account.",
                });
              }

              // Hints invalidate the cached key. The handle in the frame is untrusted.
              const cached =
                hint || Predicate.isTagged(message, "#sync")
                  ? undefined
                  : accounts.get(did);

              const source = cached ?? (yield* resolveSource(binding));

              if (source.origin !== origin) {
                yield* move(
                  routes,
                  origin,
                  source,
                  hint
                    ? { expected: cursor, cursor: seq, body: upstreamBody }
                    : undefined,
                );

                if (hint) cursor = seq;
                bindings.delete(did);

                return;
              }

              accounts.set(did, source);

              if (hint) {
                yield* store.refresh(origin, source, {
                  expected: cursor,
                  cursor: seq,
                  body: upstreamBody,
                });
                recoveries.delete(did);
                cursor = seq;

                return;
              }

              const head = yield* store.head(source.did);
              const { rev, time } = message.payload;
              let recovery = recoveries.get(source.did);

              // Repeated expiry can request another snapshot while replay
              // catches up. Keep that request when skipping covered frames.
              if ((head.detached || head.needsSnapshot) && head.snapshot) {
                const repositories = yield* SignedRepo.Repository;
                const saved = yield* repositories.open(did, head.snapshot);

                if (
                  saved.head &&
                  (rev < saved.head.rev ||
                    (Predicate.isTagged(message, "#commit") &&
                      rev === saved.head.rev &&
                      saved.head.cid.equals(message.payload.commit)))
                ) {
                  if (Predicate.isTagged(message, "#sync"))
                    yield* verifySync(
                      source,
                      message.payload,
                      null,
                      upstreamBody,
                    );

                  yield* store.refresh(origin, source, {
                    expected: cursor,
                    cursor: seq,
                    body: upstreamBody,
                  });
                  cursor = seq;

                  return;
                }
              }

              const announced = Predicate.isTagged(message, "#sync")
                ? yield* verifySync(
                    source,
                    message.payload,
                    head.snapshot,
                    upstreamBody,
                  )
                : { commit: message.payload.commit, current: false };

              // A reset can name the head already in the local log. Acknowledge
              // the upstream frame without publishing a second copy.
              if (announced.current) {
                yield* store.refresh(origin, source, {
                  expected: cursor,
                  cursor: seq,
                  body: upstreamBody,
                });
                cursor = seq;

                return;
              }

              let snapshot: Uint8Array | null = null;

              if (
                !head.needsSnapshot &&
                !recovery &&
                Predicate.isTagged(message, "#commit")
              ) {
                const update = yield* verifyIncrement(
                  binding,
                  source,
                  head.snapshot,
                  message.payload,
                  cached !== undefined,
                );

                if ("recovery" in update) recovery = update.recovery;
                else {
                  snapshot = update.snapshot;
                  accounts.set(did, update.source);
                }
              }

              let body = upstreamBody;

              if (snapshot === null) {
                if (recovery === undefined || recovery.diff.rev < rev) {
                  // A missed rotation hint can coincide with a gap. Check
                  // cached authority before requesting the full repository.
                  const current =
                    cached && !binding.signingKey
                      ? yield* resolveSource(binding)
                      : source;

                  if (current.origin !== origin) {
                    yield* move(routes, origin, current);
                    bindings.delete(did);

                    return;
                  }

                  recovery = yield* backfill(current, head.snapshot, binding);
                  accounts.set(did, current);
                }

                // The export can be ahead of a queued event. Wait for its
                // signed head to appear on this upstream stream before saving a cursor.
                if (recovery.diff.rev > rev) {
                  // Another DID may advance this provider before the matching
                  // frame. Keep the recovery requirement across a disconnect.
                  if (!head.needsSnapshot)
                    yield* store.requireSnapshots(origin, source.did);

                  recoveries.set(source.did, recovery);

                  return;
                }

                if (
                  recovery.diff.rev !== rev ||
                  !recovery.diff.commit.equals(announced.commit)
                )
                  return yield* new RejectedCommit({
                    message:
                      "The recovery snapshot does not match the upstream commit.",
                  });

                snapshot = recovery.snapshot;
                body = yield* encodeEvent({
                  ...recovery.diff,
                  seq,
                  time,
                  rebase: false,
                  tooBig: false,
                  blobs: [],
                });
              }

              const ingestSpan = yield* Effect.option(Effect.currentSpan);

              yield* rememberCommitSpan(
                announced.commit.toString(),
                "relay",
                ingestSpan,
              );

              yield* store.append(source, cursor, head, {
                cursor: seq,
                snapshot,
                body,
                upstreamBody: body === upstreamBody ? undefined : upstreamBody,
              });

              cursor = seq;
              recoveries.delete(source.did);
            },
            (process, message) =>
              publication.withPermit(
                !Predicate.isTagged(message, "#commit")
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
        ),
      );
  });

  yield* attempt.pipe(
    Effect.scoped,
    Effect.retry({
      schedule: Schedule.spaced("250 millis"),
      while: (failure) =>
        failure instanceof PendingActivation ||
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

/** Run one scoped worker per active origin. Only affected subscriptions restart on a move. */
export const ingestion = (
  sources: ReadonlyArray<RelaySource>,
  discoveryMs = 30_000,
) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const store = yield* RelayStore;

      const active = yield* Effect.forEach(
        sources,
        Effect.fnUntraced(function* (entry) {
          const origin = yield* store.activeOrigin(entry.did);
          const allowed = [entry.origin, ...(entry.migrationOrigins ?? [])];

          if (
            !allowed.includes(origin) ||
            (entry.signingKey && origin !== entry.origin)
          )
            return yield* new RejectedCommit({
              message: "The saved PDS is no longer trusted.",
            });

          return { ...entry, origin, migrationOrigins: allowed };
        }),
      );

      const routes =
        yield* SubscriptionRef.make<ReadonlyArray<RelaySource>>(active);

      for (const entry of active) {
        if (entry.migrationOrigins.length < 2) continue;

        yield* discoverMove(routes, entry).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Relay migration check failed", error),
          ),
          Effect.delay(discoveryMs),
          Effect.forever,
          Effect.forkScoped,
        );
      }

      const origins = Arr.dedupe(
        Arr.flatMap(active, (source) => source.migrationOrigins),
      );

      yield* Effect.forEach(
        origins,
        (origin) =>
          SubscriptionRef.changes(routes).pipe(
            Stream.map((entries) =>
              Arr.filter(entries, (entry) => entry.origin === origin),
            ),
            Stream.changesWith(
              Arr.makeEquivalence<RelaySource>((a, b) => a === b),
            ),
            Stream.switchMap((entries) =>
              Arr.isReadonlyArrayNonEmpty(entries)
                ? Stream.fromEffectDrain(follow(entries, routes))
                : Stream.empty,
            ),
            Stream.runDrain,
            Effect.forkScoped,
          ),
        { discard: true },
      );
    }),
  ).pipe(
    Layer.provide([
      SignedRepo.Repository.layer,
      Layer.fresh(XrpcClient.layer),
      Identity.Resolver.layer({ allowDevelopment: true }),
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
