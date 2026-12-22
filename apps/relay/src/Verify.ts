/**
 * Verifies a repo event against its configured identity and last verified head.
 */
import type { Head } from "./Store.js";
import { RepoVerificationError } from "@atproto/repo";
import { parseDidKey } from "@atproto/crypto";
import {
  Car,
  Identity,
  LexCbor,
  Repo,
  SignedRepo,
  Sync,
  Syntax,
  XrpcClient,
} from "effect-atproto";
import type { Commit } from "@repo/domain/RepoStream";
import { Array as Arr, Data, Effect, Option, Result, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

/** The account trusted at one PDS, optionally pinned to a signing key. */
export interface RelaySource {
  readonly origin: string;
  readonly did: string;
  readonly signingKey?: string;
  /** Additional PDS origins this unpinned account may move to. */
  readonly migrationOrigins?: ReadonlyArray<string>;
}

/** The PDS and signing key used to verify one account’s next commit. */
export type ResolvedSource = RelaySource & { readonly signingKey: string };

type VerificationReason = "continuity" | "signature" | "invalid";

const isVerificationError = Schema.is(Schema.instanceOf(RepoVerificationError));

const decodeSigner = Schema.decodeOption(
  LexCbor.from(Schema.Struct({ did: Syntax.Did })),
);

/** The peer uses RepoVerificationError for both DID and signature mismatches.
 * Only consider rotation when the signed root actually belongs to this DID.
 */
export const repositoryReason = Effect.fnUntraced(function* (
  failure: SignedRepo.RepositoryError,
  did: string,
  bytes: Uint8Array,
): Effect.fn.Return<VerificationReason> {
  if (failure.reason === "continuity") return "continuity";

  if (!isVerificationError(failure.cause)) return "invalid";

  const car = yield* Effect.option(Car.read(bytes, { cborOnly: true }));

  if (Option.isNone(car)) return "invalid";

  const [root] = car.value.roots;

  if (!root) return "invalid";

  const signer = Arr.findFirst(car.value.blocks, (block) =>
    block.cid.equals(root),
  ).pipe(Option.flatMap((block) => decodeSigner(block.bytes)));

  return Option.isSome(signer) && signer.value.did === did
    ? "signature"
    : "invalid";
});

export class RejectedCommit extends Data.TaggedError("RelayRejectedCommit")<{
  readonly message: string;
  readonly reason?: VerificationReason;
  readonly missingKeyAt?: string;
  readonly cause?: unknown;
}> {}

/** The destination hosts the DID but has not activated the account yet. */
export class PendingActivation extends Data.TaggedError(
  "RelayPendingActivation",
) {}

const parseKey = Option.liftThrowable(parseDidKey);

/** Resolve the account's signing key and check its PDS binding when unpinned. */
export const resolveSource = Effect.fn("Relay.resolveSource")(function* (
  source: RelaySource,
): Effect.fn.Return<
  ResolvedSource,
  RejectedCommit | Identity.ResolutionError,
  Identity.Resolver
> {
  if (source.signingKey !== undefined)
    return { ...source, signingKey: source.signingKey };

  const resolver = yield* Identity.Resolver;

  const document = yield* resolver.resolveDidDocument(source.did);

  const origin = Identity.pdsOrigin(document, { allowDevelopment: true });

  if (
    Option.isNone(origin) ||
    (origin.value !== source.origin &&
      !source.migrationOrigins?.includes(origin.value))
  )
    return yield* new RejectedCommit({
      message: "The DID document points to a different PDS.",
    });

  const key = Arr.findFirst(Identity.signingKeys(document), (candidate) =>
    Option.isSome(parseKey(candidate)),
  );

  if (Option.isNone(key))
    return yield* new RejectedCommit({
      message: "The DID document has no usable repository signing key.",
      missingKeyAt: origin.value,
    });

  return { ...source, origin: origin.value, signingKey: key.value };
});

/** Check the current provider after a gap or verify a proposed destination. */
export const hostingStatus = Effect.fn("Relay.hostingStatus")(
  function* (source: RelaySource, purpose: "recovery" | "migration") {
    const client = yield* XrpcClient;
    const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(source.did);

    const status = yield* client
      .query(Sync.getRepoStatus, {
        origin: source.origin,
        params: { did },
      })
      .pipe(
        Effect.map(({ rev: _rev, ...account }) => account),
        // The current host may have pruned the final #account event.
        // Absence says nothing about why the repository is no longer hosted.
        Effect.catchTag("XrpcRemoteError", (error) =>
          purpose === "recovery" &&
          (error.status === 400 || error.status === 404) &&
          error.reason.code === "RepoNotFound"
            ? Effect.succeed({ did, active: false })
            : Effect.fail(error),
        ),
      );

    if (status.did !== did)
      return yield* new RejectedCommit({
        message: "The provider returned status for a different DID.",
      });

    return status;
  },
  Effect.provideService(FetchHttpClient.RequestInit, {
    redirect: "error",
    credentials: "omit",
  }),
  Effect.timeout("8 seconds"),
);

/** Confirm that the PDS named by the DID actually hosts this active repository. */
export const checkDestination = Effect.fn("Relay.checkDestination")(
  function* (source: RelaySource) {
    const client = yield* XrpcClient;
    const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(source.did);
    const { origin } = source;

    const repo = yield* client
      .query(Repo.describeRepo, {
        origin,
        params: { repo: did },
      })
      .pipe(
        Effect.catchTag("XrpcRemoteError", (error) =>
          Effect.fail(
            error.status === 400 && error.reason.code === "RepoDeactivated"
              ? new PendingActivation()
              : error,
          ),
        ),
      );

    const status = yield* hostingStatus(source, "migration");

    if (repo.did !== did)
      return yield* new RejectedCommit({
        message: "The destination returned a different DID.",
      });

    return yield* status.active ? Effect.void : new PendingActivation();
  },
  Effect.provideService(FetchHttpClient.RequestInit, {
    redirect: "error",
    credentials: "omit",
  }),
  Effect.timeout("8 seconds"),
);

/**
 * Return the new repository snapshot after verifying the event against the
 * configured account and the last committed Relay snapshot.
 */
export const verifyCommit = Effect.fn("Relay.verifyCommit")(function* (
  source: ResolvedSource,
  snapshot: Head["snapshot"],
  event: Commit,
) {
  const repositories = yield* SignedRepo.Repository;

  const result = yield* Effect.result(
    repositories.verify(
      source.did,
      source.signingKey,
      Option.fromNullishOr(snapshot),
      event,
    ),
  );

  if (Result.isSuccess(result)) return result.success;

  const cause = result.failure;

  return yield* new RejectedCommit({
    message: cause.message,
    reason: yield* repositoryReason(cause, source.did, event.blocks),
    cause,
  });
});
