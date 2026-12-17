/**
 * Verifies a repo event against its configured identity and last verified head.
 */
import {
  blocksToCarFile,
  MemoryBlockstore,
  readCarWithRoot,
  Repo,
  verifyDiffCar,
  WriteOpAction,
} from "@atproto/repo";
import type { Commit } from "@repo/domain/RepoStream";
import { Array as Arr, Data, Effect } from "effect";

/** The pre-provisioned account and public signing key trusted at one PDS. */
export interface RelaySource {
  readonly origin: string;
  readonly did: string;
  readonly signingKey: string;
}

export class RejectedCommit extends Data.TaggedError("RelayRejectedCommit")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const repoOperation = <A>(message: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new RejectedCommit({ message, cause }),
  });

const loadHead = Effect.fn("Relay.loadHead")(function* (snapshot: Uint8Array) {
  const { root, blocks } = yield* repoOperation(
    "Could not read the verified repo snapshot.",
    () => readCarWithRoot(snapshot),
  );

  const storage = new MemoryBlockstore(blocks);

  const repo = yield* repoOperation(
    "Could not open the verified repo head.",
    () => Repo.load(storage, root),
  );

  return { storage, repo };
});

/**
 * Check the signature, CAR blocks, previous head, and advertised record operations.
 * Return a snapshot only after the event is fully verified.
 */
export const verifyCommit = Effect.fn("Relay.verifyCommit")(function* (
  source: RelaySource,
  snapshot: Uint8Array | null,
  event: Commit,
) {
  if (event.repo !== source.did)
    return yield* new RejectedCommit({
      message: "The repository does not belong to this upstream.",
    });

  if (event.blocks.byteLength > 2_000_000)
    return yield* new RejectedCommit({
      message: "The commit event exceeds the CAR diff limit.",
    });

  const previous = snapshot === null ? null : yield* loadHead(snapshot);
  const prior = previous?.repo.commit;

  if (
    event.since !== (prior?.rev ?? null) ||
    String(event.prevData) !== String(prior?.data)
  )
    return yield* new RejectedCommit({
      message: "The event does not continue the verified repo head.",
    });

  const diff = yield* repoOperation(
    "Could not verify the signed repo diff.",
    () =>
      verifyDiffCar(
        previous?.repo ?? null,
        event.blocks,
        source.did,
        source.signingKey,
      ),
  );

  if (
    !diff.commit.cid.equals(event.commit) ||
    diff.commit.rev !== event.rev ||
    (prior && event.rev <= prior.rev)
  )
    return yield* new RejectedCommit({
      message:
        "The event CID or revision does not match a newer verified commit.",
    });

  const matches =
    diff.writes.length === event.ops.length &&
    Arr.every(diff.writes, (write, index) => {
      const operation = event.ops[index];

      return (
        write.action === WriteOpAction.Create &&
        operation !== undefined &&
        operation.path === `${write.collection}/${write.rkey}` &&
        operation.cid.equals(write.cid)
      );
    });

  if (!matches)
    return yield* new RejectedCommit({
      message: "The event operations do not match the verified repo diff.",
    });

  const storage = previous?.storage ?? new MemoryBlockstore();

  const repo = yield* repoOperation(
    "Could not apply the verified repo diff.",
    () => Repo.createFromCommit(storage, diff.commit),
  );

  return yield* repoOperation(
    "Could not save the verified repo snapshot.",
    () => blocksToCarFile(repo.cid, storage.blocks),
  );
});
