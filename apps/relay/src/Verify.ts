/**
 * Verifies a repo event against its configured identity and last verified head.
 */
import type { Head } from "./Store.js";
import { parseDidKey } from "@atproto/crypto";
import {
  Identity,
  Repo,
  SignedRepo,
  Sync,
  Syntax,
  XrpcClient,
} from "@effect-atproto/core";
import type { Commit } from "@repo/domain/RepoStream";
import { Array as Arr, Data, Effect, Option, Predicate, Schema } from "effect";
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

export class RejectedCommit extends Data.TaggedError("RelayRejectedCommit")<{
  readonly message: string;
  readonly reason?: SignedRepo.VerificationError["reason"]["_tag"];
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
    const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(source.did);

    const status = yield* XrpcClient.query(Sync.getRepoStatus, {
      origin: source.origin,
      params: { did },
    }).pipe(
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
    const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(source.did);
    const { origin } = source;

    const repo = yield* XrpcClient.query(Repo.describeRepo, {
      origin,
      params: { repo: did },
    }).pipe(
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

  return yield* repositories
    .verify({
      did: source.did,
      signingKey: source.signingKey,
      previous: Option.fromNullishOr(snapshot),
      event,
    })
    .pipe(
      Effect.mapError((cause) =>
        Predicate.isTagged(cause, "SignedVerificationError")
          ? new RejectedCommit({
              message: cause.message,
              reason: cause.reason._tag,
              cause,
            })
          : new RejectedCommit({ message: cause.message, cause }),
      ),
    );
});
