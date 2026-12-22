/**
 * Verifies a repo event against its configured identity and last verified head.
 */
import { parseDidKey } from "@atproto/crypto";
import {
  Identity,
  Repo,
  SignedRepo,
  Sync,
  Syntax,
  XrpcClient,
  XrpcRemoteError,
} from "effect-atproto";
import type { Commit } from "@repo/domain/RepoStream";
import { Array as Arr, Data, Effect, Option, Schema } from "effect";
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
  readonly cause?: unknown;
}> {}

/** The destination hosts the DID but has not activated the account yet. */
export class PendingActivation extends Data.TaggedError(
  "RelayPendingActivation",
)<{}> {}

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
    !origin ||
    (origin !== source.origin && !source.migrationOrigins?.includes(origin))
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

  return { ...source, origin, signingKey: key.value };
});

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
        Effect.catchIf(
          (error) =>
            error instanceof XrpcRemoteError &&
            error.status === 400 &&
            error.reason.code === "RepoDeactivated",
          () => Effect.fail(new PendingActivation()),
        ),
      );

    const status = yield* client.query(Sync.getRepoStatus, {
      origin,
      params: { did },
    });

    if (repo.did !== did || status.did !== did)
      return yield* new RejectedCommit({
        message: "The destination returned a different DID.",
      });

    if (!status.active) return yield* new PendingActivation();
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
