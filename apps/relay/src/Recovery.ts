/**
 * Download the configured PDS's current snapshot for verified Relay catch-up.
 */
import { type Head, RelayStore } from "./Store.js";
import { decodeCommit, checkSignature, invalidSync } from "./SignedCommit.js";
import {
  Car,
  LexCbor,
  SignedRepo,
  Syntax,
  XrpcClient,
} from "@effect-atproto/core";
import { type Commit, getRepo, SyncEvent } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  ByteSize,
  DateTime,
  Effect,
  Equal,
  Option,
  Result,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient } from "effect/http";
import {
  RejectedCommit,
  resolveSource,
  verifyCommit,
  type RelaySource,
  type ResolvedSource,
} from "./Verify.js";

/** Check the single signed CAR block before trusting a reset or fetching a snapshot. */
export const verifySync = Effect.fn("Relay.verifySync")(function* (
  source: ResolvedSource,
  event: SyncEvent,
  previous: Head["snapshot"],
  upstreamBody: Uint8Array,
) {
  const archive = yield* Car.read(event.blocks, { cborOnly: true }).pipe(
    Effect.mapError(invalidSync),
  );

  const [root] = archive.roots;
  const [block] = archive.blocks;

  if (
    !root ||
    !block ||
    archive.roots.length !== 1 ||
    archive.blocks.length !== 1
  )
    return yield* invalidSync();

  const obj = yield* decodeCommit(block.bytes, root);

  if (
    obj.did !== source.did ||
    obj.rev !== event.rev ||
    !Schema.is(Syntax.Tid)(obj.rev)
  )
    return yield* invalidSync();

  const repositories = yield* SignedRepo.Repository;

  const { head } = yield* repositories.open({
    did: source.did,
    bytes: Option.fromNullishOr(previous),
  });

  // The exact signed block may predate a key rotation.
  if (Option.isSome(head) && head.value.cid.equals(root))
    return { commit: root, current: true };

  if (Option.isSome(head) && event.rev <= head.value.rev)
    return yield* invalidSync();

  const store = yield* RelayStore;
  const verified = yield* store.pendingReset(source.origin, event.seq);

  if (Option.isSome(verified)) {
    if (!Equal.equals(verified.value, upstreamBody))
      return yield* invalidSync();
  } else {
    if (!(yield* checkSignature(obj, source.signingKey)))
      return yield* invalidSync();

    yield* store.rememberReset(source.origin, event.seq, upstreamBody);
  }

  return { commit: root, current: false };
});

const maxSnapshotBytes = ByteSize.toNumberUnsafe(ByteSize.mebibytes(16));

const tooLarge = () =>
  new RejectedCommit({
    message: "The recovery snapshot exceeds the Relay size limit.",
  });

const downloadSnapshot = Effect.fn("Relay.downloadSnapshot")(
  function* (source: RelaySource) {
    const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(source.did).pipe(
      Effect.mapError(
        (cause) =>
          new RejectedCommit({
            message: "Invalid upstream account DID.",
            cause,
          }),
      ),
    );

    const download = yield* XrpcClient.query(getRepo, {
      origin: source.origin,
      params: { did },
    });

    if (
      download.contentLength !== undefined &&
      download.contentLength > maxSnapshotBytes
    )
      return yield* tooLarge();

    const chunks: Array<Uint8Array> = [];
    let size = 0;

    yield* Stream.runForEach(download.body, (bytes) =>
      Effect.suspend(() => {
        size += bytes.byteLength;

        if (size > maxSnapshotBytes) return Effect.fail(tooLarge());

        chunks.push(bytes);

        return Effect.void;
      }),
    );

    const snapshot = new Uint8Array(size);
    let offset = 0;

    for (const chunk of chunks) {
      snapshot.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return snapshot;
  },
  Effect.scoped,
  Effect.provideService(FetchHttpClient.RequestInit, {
    redirect: "error",
    credentials: "omit",
  }),
  Effect.timeout("8 seconds"),
);

/** Recover a pruned head or confirm that its signed root is already stored. */
export const recoverExpired = Effect.fn("Relay.recoverExpired")(function* (
  source: ResolvedSource,
  previous: Head["snapshot"],
) {
  const repositories = yield* SignedRepo.Repository;
  const snapshot = yield* downloadSnapshot(source);

  if (previous) {
    const { head } = yield* repositories.open({
      did: source.did,
      bytes: Option.fromNullishOr(previous),
    });

    const { roots } = yield* Car.read(snapshot, { cborOnly: true });

    if (
      roots.length === 1 &&
      roots[0] &&
      Option.isSome(head) &&
      head.value.cid.equals(roots[0])
    )
      return null;
  }

  return yield* repositories.recover({
    did: source.did,
    signingKey: source.signingKey,
    previous: Option.fromNullishOr(previous),
    snapshot,
  });
});

/** Fully verify an upstream snapshot and derive its transition from the last saved head. */
export const backfill = Effect.fn("Relay.backfill")(function* (
  source: ResolvedSource,
  previous: Head["snapshot"],
  binding: RelaySource,
) {
  const repositories = yield* SignedRepo.Repository;
  const snapshot = yield* downloadSnapshot(source);

  const verify = (key: string) =>
    repositories.recover({
      did: source.did,
      signingKey: key,
      previous: Option.fromNullishOr(previous),
      snapshot,
    });

  if (binding.signingKey) return yield* verify(source.signingKey);

  return yield* verify(source.signingKey).pipe(
    Effect.catchReason(
      "SignedVerificationError",
      "SignatureMismatch",
      Effect.fnUntraced(function* (_, failure) {
        // A rotation can finish while the export is in flight. Retry the same
        // bytes only if the DID still confirms this provider and has a new key.
        const refreshed = yield* resolveSource(binding);

        if (
          refreshed.origin !== source.origin ||
          refreshed.signingKey === source.signingKey
        )
          return yield* failure;

        return yield* verify(refreshed.signingKey);
      }),
    ),
  );
});

/** Verify an incremental write or obtain a signed snapshot across a gap or key change. */
export const verifyIncrement = Effect.fn("Relay.verifyIncrement")(function* (
  {
    binding,
    source,
    cached,
  }: {
    readonly binding: RelaySource;
    readonly source: ResolvedSource;
    readonly cached: boolean;
  },
  previous: Head["snapshot"],
  event: Commit,
) {
  const result = yield* Effect.result(verifyCommit(source, previous, event));

  if (Result.isSuccess(result)) return { source, snapshot: result.success };

  const failure = result.failure;

  if (failure.reason === "Continuity") return { recovery: undefined };

  if (binding.signingKey || failure.reason !== "SignatureMismatch")
    return yield* failure;

  if (cached) {
    // A missed hint can leave a live worker using a retired key.
    const refreshed = yield* resolveSource(binding);

    if (refreshed.origin !== source.origin) return yield* failure;

    if (refreshed.signingKey !== source.signingKey) {
      const snapshot = yield* verifyCommit(refreshed, previous, event);

      return { source: refreshed, snapshot };
    }

    if (previous) return yield* failure;
  }

  // An initial identity hint may already have cached the current key before
  // the first old-key write arrives. Only a newer verified head can bridge it.
  const recovery = yield* backfill(source, previous, binding);

  if (recovery.diff.rev <= event.rev) return yield* failure;

  return { recovery };
});

/** Re-emit the verified signed block when a quiet reactivation confirms the stored root. */
export const confirmHead = Effect.fn("Relay.confirmHead")(function* (
  did: string,
  snapshot: Uint8Array,
) {
  const account = yield* Schema.decodeUnknownEffect(Syntax.Did)(did);
  const repositories = yield* SignedRepo.Repository;

  const { head } = yield* repositories.open({
    did,
    bytes: Option.some(snapshot),
  });

  if (Option.isNone(head)) return yield* invalidSync();

  const archive = yield* Car.read(snapshot, { cborOnly: true });

  const blocks = yield* Car.write(
    [head.value.cid],
    Arr.filter(archive.blocks, (block) => block.cid.equals(head.value.cid)),
  );

  return yield* Schema.encodeEffect(LexCbor.from(SyncEvent))({
    did: account,
    seq: 1,
    time: DateTime.formatIso(yield* DateTime.now),
    blocks,
    rev: head.value.rev,
  });
});
