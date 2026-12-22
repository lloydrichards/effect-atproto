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
  type XrpcRemoteError,
  type Xrpc,
} from "effect-atproto";
import { followSubscription } from "../../../infra/Subscription.js";
import { PostTraceSpan } from "@repo/domain/PostTrace";
import {
  rememberCommitSpan,
  traceCommitFrame,
  withCommitConsumer,
} from "../../../infra/PostTraceContext.js";
import {
  Account,
  Commit,
  subscribeRepos,
  SyncEvent,
} from "@repo/domain/RepoStream";
import {
  Array as Arr,
  type Data,
  DateTime,
  Effect,
  Equal,
  Layer,
  Option,
  Predicate,
  Semaphore,
  Schema,
  Stream,
  String as Text,
  SubscriptionRef,
} from "effect";
import {
  backfill,
  recoverExpired,
  confirmHead,
  verifyIncrement,
  verifySync,
} from "./Recovery.js";
import { type Head, type UpstreamBoundary, RelayStore } from "./Store.js";
import {
  checkDestination,
  hostingStatus,
  RejectedCommit,
  resolveSource,
  type RelaySource,
  type ResolvedSource,
} from "./Verify.js";

// Identity hints update Relay routing and never reach the public feed.
const IdentityEvent = Sync.subscribeRepos.message["#identity"];

const upstream = {
  ...subscribeRepos,
  message: {
    ...subscribeRepos.message,
    "#identity": IdentityEvent,
  },
} as const;

const encodeAccount = Schema.encodeEffect(LexCbor.from(Account));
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

type Frame = Exclude<Message, { readonly _tag: "#info" }>;

type WriteFrame = Data.TaggedEnum.Value<Frame, "#commit" | "#sync">;

interface WriteContext {
  readonly source: ResolvedSource;
  readonly binding: RelaySource;
  readonly cached: boolean;
  readonly head: Head;
}

function encodeUpstream(message: Frame) {
  if (Predicate.isTagged(message, "#identity"))
    return encodeIdentity(message.payload);

  if (Predicate.isTagged(message, "#account"))
    return encodeAccount(message.payload);

  if (Predicate.isTagged(message, "#sync")) return encodeSync(message.payload);

  return encodeEvent(message.payload);
}

function encodeRecovery(diff: SignedRepo.RepoDiff, seq: number, time: string) {
  return encodeEvent({
    ...diff,
    seq,
    time,
    rebase: false,
    tooBig: false,
    blobs: [],
  });
}

function unavailableExport(error: XrpcRemoteError) {
  return (
    error.nsid === Sync.getRepo.nsid &&
    (error.status === 400 || error.status === 403 || error.status === 404) &&
    Arr.some(Sync.getRepo.errors, (code) => code === error.reason.code)
  );
}

type Routes = SubscriptionRef.SubscriptionRef<ReadonlyArray<RelaySource>>;

// PLC distinguishes a tombstoned DID (410) from one it never served (404).
// Neither response establishes account status. The saved PDS must confirm it.
const missingDocument = (error: Identity.ResolutionError) =>
  error.reason === "document-not-found" ||
  (error.reason === "status" &&
    error.status === 410 &&
    Text.startsWith(error.identifier, "did:plc:"));

const warnMigration = (
  did: string,
  origin: string,
  failure: RejectedCommit | Identity.ResolutionError,
) =>
  Effect.logWarning("Relay migration lookup failed", failure).pipe(
    Effect.annotateLogs({ did, origin }),
    Effect.as(undefined),
  );

const saveMove = Effect.fn("Relay.saveMove")(function* (
  routes: Routes,
  origin: string,
  source: RelaySource,
  boundary?: UpstreamBoundary | "pendingStatus",
) {
  const store = yield* RelayStore;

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

const move = (
  routes: Routes,
  origin: string,
  source: RelaySource,
  boundary?: UpstreamBoundary,
) =>
  checkDestination(source).pipe(
    Effect.andThen(saveMove(routes, origin, source, boundary)),
  );

// A deleted account can lose its DID document before its final status.
// A confirmed host can report account status without a repository key.
// Moving hosts and accepting writes still require a usable signing key.
const statusSource = (binding: RelaySource) =>
  (binding.migrationOrigins?.length ?? 0) > 1
    ? resolveSource(binding).pipe(
        Effect.catchTags({
          IdentityResolutionError: (error) =>
            missingDocument(error)
              ? Effect.succeed(binding)
              : Effect.fail(error),
          RelayRejectedCommit: (error) =>
            error.missingKeyAt === binding.origin
              ? Effect.succeed(binding)
              : Effect.fail(error),
        }),
      )
    : Effect.succeed(binding);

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

    const readStatus = Effect.fnUntraced(function* (source: RelaySource) {
      const account = yield* hostingStatus(source, "recovery");

      const body = yield* encodeAccount({
        ...account,
        seq: 1,
        time: DateTime.formatIso(yield* DateTime.now),
      });

      return { active: account.active, body };
    });

    const recoverStatus = Effect.fnUntraced(function* (
      binding: RelaySource,
      generation?: number,
    ) {
      // Live frames already hold the permit. Quiet lookups and destination
      // checks can both span another expiry, so guard only the resulting write.
      const publish = <A, E, R>(save: Effect.Effect<A, E, R>) =>
        generation === undefined
          ? save
          : publication.withPermit(
              Effect.suspend(() =>
                generation === expiry ? Effect.asVoid(save) : Effect.void,
              ),
            );

      const source = yield* statusSource(binding);

      if (source.origin !== origin) {
        yield* checkDestination(source);
        yield* publish(saveMove(routes, origin, source, "pendingStatus"));

        return;
      }

      const { active, body } = yield* readStatus(source);

      yield* publish(
        store
          .account(source, { cursor: null, body }, active)
          .pipe(Effect.map(() => accounts.delete(source.did))),
      );
    });

    const catchUp = Effect.fnUntraced(function* (did: string) {
      const binding = bindings.get(did);

      if (!binding || recoveries.has(did)) return;

      const generation = expiry;
      let head = yield* store.head(did);

      if (head.statusPending) {
        yield* recoverStatus(binding, generation);
        head = yield* store.head(did);
      }

      if (head.inactive || head.statusPending) return;

      const publish = <E>(save: Effect.Effect<void, E>) =>
        publication.withPermit(
          Effect.suspend(() =>
            generation !== expiry || recoveries.has(did) ? Effect.void : save,
          ),
        );

      // The repository can disappear after an active status reply. Return to
      // the status step so only the hosting PDS can confirm inactivity.
      const recheck = publish(store.recheckStatus(binding, head)).pipe(
        Effect.as(undefined),
      );

      const update = yield* resolveSource(binding).pipe(
        Effect.flatMap((source) =>
          source.origin === origin
            ? recoverExpired(source, head.snapshot)
            : Effect.undefined,
        ),
        Effect.catchTags({
          IdentityResolutionError: (error) =>
            missingDocument(error) ? recheck : Effect.fail(error),
          XrpcRemoteError: (error) =>
            unavailableExport(error) ? recheck : Effect.fail(error),
        }),
      );

      if (update === undefined) return;

      let body =
        update &&
        // The event reader assigns the public Relay sequence.
        (yield* encodeRecovery(
          update.diff,
          1,
          DateTime.formatIso(yield* DateTime.now),
        ));

      if (!update && head.activation !== null && head.snapshot)
        body = yield* confirmHead(did, head.snapshot);

      yield* publish(
        store.reconcile(binding, head, update?.snapshot ?? head.snapshot, body),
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

    // A final status frame may be queued behind a vanished document or
    // export. Only the hosting PDS can confirm that the account is inactive.
    const confirmInactive = Effect.fnUntraced(function* (
      binding: RelaySource,
      boundary: UpstreamBoundary,
      error: Identity.ResolutionError | XrpcRemoteError,
    ) {
      const source = Predicate.isTagged(error, "IdentityResolutionError")
        ? binding
        : yield* statusSource(binding);

      if (source.origin !== origin) return yield* error;

      const { active, body } = yield* readStatus(source);

      if (active) return yield* error;

      yield* store.account(
        source,
        { ...boundary, upstreamBody: boundary.body, body },
        false,
      );
      accounts.delete(source.did);
      recoveries.delete(source.did);
      cursor = boundary.cursor;

      return undefined;
    });

    const applyAccount = Effect.fnUntraced(function* (
      binding: RelaySource,
      boundary: UpstreamBoundary,
      active: boolean,
    ) {
      const { did } = binding;

      const source = yield* statusSource(binding);

      if (source.origin !== origin) {
        // The destination owns activation. An inactive notice on the
        // previous host must not block its remaining accounts.
        const moved = yield* move(routes, origin, source, boundary).pipe(
          Effect.as(true),
          Effect.catchTag("RelayPendingActivation", (error) =>
            active ? Effect.fail(error) : Effect.succeed(false),
          ),
        );

        if (!moved) return;

        bindings.delete(did);
      } else {
        yield* store.account(binding, boundary, active);
      }

      accounts.delete(did);
      recoveries.delete(did);
      cursor = boundary.cursor;
    });

    const checkAnnouncement = Effect.fnUntraced(function* (
      message: WriteFrame,
      { source, head }: WriteContext,
      boundary: UpstreamBoundary,
    ) {
      const { did } = source;
      const { rev } = message.payload;
      const upstreamBody = boundary.body;

      // Repeated expiry can request another snapshot while replay
      // catches up. Keep that request when skipping covered frames.
      if ((head.detached || head.needsSnapshot) && head.snapshot) {
        const repositories = yield* SignedRepo.Repository;
        const saved = yield* repositories.open(did, Option.some(head.snapshot));

        if (
          Option.isSome(saved.head) &&
          (rev < saved.head.value.rev ||
            (Predicate.isTagged(message, "#commit") &&
              rev === saved.head.value.rev &&
              saved.head.value.cid.equals(message.payload.commit)))
        ) {
          if (Predicate.isTagged(message, "#sync"))
            yield* verifySync(source, message.payload, null, upstreamBody);

          yield* store.refresh(origin, source, boundary);
          cursor = boundary.cursor;

          return Option.none();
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

      // A retained reset can predate the current export. Keep the snapshot
      // check pending for reactivation and quiet catch-up.
      if (announced.current) {
        yield* store.refresh(origin, source, boundary);
        cursor = boundary.cursor;

        return Option.none();
      }

      return Option.some(announced.commit);
    });

    const verifyOrRecoverWrite = Effect.fnUntraced(function* (
      message: WriteFrame,
      { binding, source, cached, head }: WriteContext,
      boundary: UpstreamBoundary,
      commit: Commit["commit"],
    ) {
      const { did } = binding;
      const { rev, time } = message.payload;
      let recovery = recoveries.get(source.did);

      if (
        !head.needsSnapshot &&
        !recovery &&
        Predicate.isTagged(message, "#commit")
      ) {
        const update = yield* verifyIncrement(
          { binding, source, cached },
          head.snapshot,
          message.payload,
        );

        if ("recovery" in update) recovery = update.recovery;
        else {
          accounts.set(did, update.source);

          return Option.some({
            snapshot: update.snapshot,
            body: boundary.body,
          });
        }
      }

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

          return Option.none();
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

        return Option.none();
      }

      if (recovery.diff.rev !== rev || !recovery.diff.commit.equals(commit))
        return yield* new RejectedCommit({
          message: "The recovery snapshot does not match the upstream commit.",
        });

      const body = yield* encodeRecovery(recovery.diff, boundary.cursor, time);

      return Option.some({ snapshot: recovery.snapshot, body });
    });

    const applyWrite = Effect.fnUntraced(function* (
      message: WriteFrame,
      context: WriteContext,
      boundary: UpstreamBoundary,
    ) {
      const { source, head } = context;
      const announcement = yield* checkAnnouncement(message, context, boundary);

      if (Option.isNone(announcement)) return;

      const write = yield* verifyOrRecoverWrite(
        message,
        context,
        boundary,
        announcement.value,
      );

      if (Option.isNone(write)) return;

      const { snapshot, body } = write.value;

      const ingestSpan = yield* Effect.option(Effect.currentSpan);

      yield* rememberCommitSpan(
        announcement.value.toString(),
        "relay",
        ingestSpan,
      );

      const event = { cursor: boundary.cursor, snapshot, body };

      yield* store.append(
        source,
        cursor,
        head,
        body === boundary.body
          ? event
          : { ...event, upstreamBody: boundary.body },
      );

      cursor = boundary.cursor;
      recoveries.delete(source.did);
    });

    const applyFrame = Effect.fnUntraced(function* (
      message: Frame,
      binding: RelaySource,
      boundary: UpstreamBoundary,
    ) {
      const { did } = binding;
      const hint = Predicate.isTagged(message, "#identity");

      // Status comes from the current hosting service. An inactive
      // account may no longer have a resolvable DID document.
      if (Predicate.isTagged(message, "#account"))
        return yield* applyAccount(binding, boundary, message.payload.active);

      let head = yield* store.head(did);

      if (!hint && head.statusPending) {
        yield* recoverStatus(binding);

        if ((yield* store.activeOrigin(did)) !== origin) {
          bindings.delete(did);

          return undefined;
        }

        head = yield* store.head(did);
      }

      if (!hint && head.inactive) {
        yield* store.refresh(origin, binding, boundary);
        cursor = boundary.cursor;

        return undefined;
      }

      // Hints invalidate the cached key. The handle in the frame is untrusted.
      const cached =
        hint || Predicate.isTagged(message, "#sync")
          ? undefined
          : accounts.get(did);

      const source = cached ?? (yield* resolveSource(binding));

      if (source.origin !== origin) {
        yield* move(routes, origin, source, hint ? boundary : undefined);

        if (hint) cursor = boundary.cursor;
        bindings.delete(did);

        return undefined;
      }

      accounts.set(did, source);

      if (hint) {
        yield* store.refresh(origin, source, boundary);
        recoveries.delete(did);
        cursor = boundary.cursor;

        return undefined;
      }

      return yield* applyWrite(
        message,
        { source, binding, cached: cached !== undefined, head },
        boundary,
      );
    });

    const handleUnbound = Effect.fnUntraced(function* (
      message: Frame,
      did: string,
    ) {
      const hint = Predicate.isTagged(message, "#identity");
      const active = yield* SubscriptionRef.get(routes);

      const migration = Arr.findFirst(
        active,
        (entry) =>
          entry.did === did &&
          entry.migrationOrigins?.includes(origin) === true,
      );

      if (Option.isSome(migration)) {
        const entry = migration.value;
        // Another worker may already have triggered a restart.

        if (entry.origin === origin) return yield* Effect.never;

        // A former host cannot deactivate the account. An identity
        // hint or inactive status there carries no writes to replay.
        const inactive =
          Predicate.isTagged(message, "#account") && !message.payload.active;

        const lookup = resolveSource(entry);

        const resolved = yield* hint || inactive
          ? lookup.pipe(
              Effect.catchTags({
                RelayRejectedCommit: (failure) =>
                  failure.missingKeyAt !== undefined
                    ? warnMigration(did, origin, failure)
                    : Effect.undefined,
                IdentityResolutionError: (failure) =>
                  missingDocument(failure)
                    ? Effect.undefined
                    : warnMigration(did, origin, failure),
              }),
            )
          : lookup;

        if (resolved?.origin !== origin) return undefined;

        if (hint || inactive) {
          yield* move(routes, entry.origin, resolved).pipe(
            Effect.catchTag("RelayPendingActivation", () => Effect.void),
          );

          return undefined;
        }

        yield* move(routes, entry.origin, resolved);

        // The new subscription must replay this frame from the
        // existing destination checkpoint before advancing it.
        return yield* Effect.never;
      }

      if (hint || Predicate.isTagged(message, "#account")) return undefined;

      return yield* new RejectedCommit({
        message: "The update belongs to an unconfigured upstream account.",
      });
    });

    yield* client
      .subscribe(upstream, {
        origin,
        params: { cursor: checkpoint.cursor },
        traceFrame: (message) =>
          Predicate.isTagged(message, "#commit")
            ? trace(message)
            : Effect.succeedNone,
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

                return undefined;
              }

              const { seq } = message.payload;
              const replayed = firstEvent && seq === checkpoint.cursor;
              firstEvent = false;

              const upstreamBody = yield* encodeUpstream(message);

              // A reconnect can replay the original upstream event at the cursor,
              // even when the Relay published a recovered transition there.
              if (
                replayed &&
                checkpoint.body &&
                Equal.equals(checkpoint.body, upstreamBody)
              )
                return undefined;

              if (seq <= lastSeen)
                return yield* new RejectedCommit({
                  message: "The upstream sequence repeated or moved backwards.",
                });

              lastSeen = seq;

              const did = Predicate.isTagged(message, "#commit")
                ? message.payload.repo
                : message.payload.did;

              const binding = bindings.get(did);

              if (!binding) return yield* handleUnbound(message, did);

              const boundary = {
                expected: cursor,
                cursor: seq,
                body: upstreamBody,
              };

              return yield* applyFrame(message, binding, boundary).pipe(
                Effect.catchTags({
                  RelayRejectedCommit: (error) => {
                    const control =
                      Predicate.isTagged(message, "#identity") ||
                      (Predicate.isTagged(message, "#account") &&
                        !message.payload.active);

                    if (!control || error.missingKeyAt === undefined)
                      return Effect.fail(error);

                    // Never reuse a cached key after a failed refresh. A write
                    // must resolve the account again before verification.
                    accounts.delete(did);
                    recoveries.delete(did);

                    return warnMigration(did, origin, error);
                  },
                  IdentityResolutionError: (error) =>
                    missingDocument(error)
                      ? confirmInactive(binding, boundary, error)
                      : Effect.fail(error),
                  XrpcRemoteError: (error) =>
                    unavailableExport(error)
                      ? confirmInactive(binding, boundary, error)
                      : Effect.fail(error),
                }),
              );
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

  // Keep following transient disconnects until the subscription scope closes.
  const reconnect = (failure: Effect.Error<typeof attempt>) =>
    Predicate.isTagged(failure, "RelayPendingActivation") ||
    Predicate.isTagged(failure, "XrpcTransportError") ||
    (Predicate.isTagged(failure, "XrpcRemoteError") && failure.status >= 500) ||
    (Predicate.isTagged(failure, "IdentityResolutionError") &&
      (failure.reason === "transport" ||
        (failure.reason === "status" &&
          (failure.status === 429 || (failure.status ?? 0) >= 500)))) ||
    Predicate.isTagged(failure, "TimeoutError") ||
    (Predicate.isTagged(failure, "XrpcSubscriptionError") &&
      (Predicate.isTagged(failure.reason, "Open") ||
        Predicate.isTagged(failure.reason, "Closed") ||
        Predicate.isTagged(failure.reason, "Read") ||
        (Predicate.isTagged(failure.reason, "Remote") &&
          failure.reason.error.code === "InternalServerError")));

  yield* attempt.pipe(
    Effect.scoped,
    followSubscription(origin, reconnect),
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
          const migrations = entry.migrationOrigins ?? [];
          const allowed = [entry.origin, ...migrations];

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

      yield* Effect.forEach(
        Arr.filter(active, (entry) => entry.migrationOrigins.length >= 2),
        (entry) =>
          discoverMove(routes, entry).pipe(
            Effect.catch((error) =>
              Effect.logWarning("Relay migration check failed", error),
            ),
            Effect.delay(discoveryMs),
            Effect.forever,
            Effect.forkScoped,
          ),
        { discard: true },
      );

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
      // An enclosing app may already have an XRPC client for a different transport.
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
