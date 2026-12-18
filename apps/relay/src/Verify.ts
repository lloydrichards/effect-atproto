/**
 * Verifies a repo event against its configured identity and last verified head.
 */
import { parseDidKey } from "@atproto/crypto";
import { Identity, SignedRepo } from "effect-atproto";
import type { Commit } from "@repo/domain/RepoStream";
import { Array as Arr, Data, Effect, Option } from "effect";

/** The account trusted at one PDS, optionally pinned to a signing key. */
export interface RelaySource {
  readonly origin: string;
  readonly did: string;
  readonly signingKey?: string;
}

type ResolvedSource = RelaySource & { readonly signingKey: string };

export class RejectedCommit extends Data.TaggedError("RelayRejectedCommit")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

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

  if (
    Identity.pdsOrigin(document, { allowDevelopment: true }) !== source.origin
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
    });

  return { ...source, signingKey: key.value };
});

/**
 * Return the new repository snapshot after verifying the event against the
 * configured account and the last committed Relay snapshot.
 */
export const verifyCommit = Effect.fn("Relay.verifyCommit")(function* (
  source: ResolvedSource,
  snapshot: Uint8Array | null,
  event: Commit,
) {
  const repositories = yield* SignedRepo.Repository;

  return yield* repositories
    .verify(source.did, source.signingKey, snapshot, event)
    .pipe(
      Effect.mapError(
        (cause) => new RejectedCommit({ message: cause.message, cause }),
      ),
    );
});
