import type * as Reference from "@atproto/repo";
import { isMap, prepareRecordValue } from "./cbor.js";
import { equivalent, isCborCid, isDaslCid, type CborCid } from "./cid.js";
import { Array as Arr, Effect, Option, Schema, String as Text } from "effect";
import * as Car from "../Car.js";
import type * as LexCbor from "../LexCbor.js";
import { Nsid, RecordKey, Tid } from "../Syntax.js";

import type {
  RecordOperation,
  RecordInput,
  Repository,
  RecoveredSnapshot,
  RepoDiff,
  SigningKey,
  Snapshot,
} from "../SignedRepo.js";
import {
  RecordAlreadyExists,
  RecordNotFound,
  RepositoryError,
} from "../SignedRepoErrors.js";

// Resolve the optional peer at runtime so clients can bundle the SDK without it.
const referencePackage = "@atproto/repo";

// SAFETY: The runtime module name matches the exact peer used for these types.
const {
  BlockMap,
  MemoryBlockstore,
  Repo,
  verifyDiff,
  verifyRepo,
  WriteOpAction,
} = (await import(/* @vite-ignore */ referencePackage)) as typeof Reference;

const maxDiffBytes = 2_000_000;
const isNsid = Schema.is(Nsid);

const isCollection = (
  value: string,
): value is `${string}.${string}.${string}` => isNsid(value);

const isRecordKey = Schema.is(RecordKey);
const isTid = Schema.is(Tid);

const attempt = <A>(
  operation: RepositoryError["operation"],
  message: string,
  run: () => PromiseLike<A>,
) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new RepositoryError({ operation, message, cause }),
  });

const isRepoBlock = (
  block: Car.Block,
): block is Car.Block & { readonly cid: CborCid } => isCborCid(block.cid);

const readArchive = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  operation: "open" | "verify",
) {
  const archive = yield* Car.read(bytes, { cborOnly: true }).pipe(
    Effect.mapError(
      (cause) =>
        new RepositoryError({
          operation,
          message: "Could not read the repo CAR.",
          cause,
        }),
    ),
  );

  const [root] = archive.roots;

  if (root === undefined || !isCborCid(root))
    return yield* new RepositoryError({
      operation,
      message:
        "A repository CAR must have a DAG-CBOR commit as its first root.",
    });

  if (!Arr.every(archive.blocks, isRepoBlock))
    return yield* new RepositoryError({
      operation,
      message: "Expected DAG-CBOR repository blocks.",
    });

  return { root, blocks: new BlockMap<CborCid>(archive.blocks) };
});

const exportCar = (
  operation: "stage" | "verify",
  root: LexCbor.CidLink,
  blocks: Iterable<Car.Block>,
) =>
  Car.write([root], blocks).pipe(
    Effect.mapError(
      (cause) =>
        new RepositoryError({
          operation,
          message: "Could not export the repo CAR.",
          cause,
        }),
    ),
  );

const readRecord = Effect.fnUntraced(function* (
  storage: Reference.MemoryBlockstore,
  path: string,
  cid: LexCbor.CidLink,
) {
  const bytes = yield* attempt("read", "Could not read the record block.", () =>
    storage.getBytes(cid),
  );

  if (bytes === null)
    return yield* new RepositoryError({
      operation: "read",
      message: "The record block is missing.",
    });

  return { path, cid, bytes };
});

type Opened = {
  readonly repo: Reference.Repo;
  readonly storage: Reference.MemoryBlockstore;
};

type Operations = typeof Repository.Service;

const load = Effect.fnUntraced(function* (
  ...[did, bytes, expectedCid]: Parameters<Operations["open"]>
): Effect.fn.Return<Option.Option<Opened>, RepositoryError> {
  if (Option.isNone(bytes)) {
    if (expectedCid !== undefined && Option.isSome(expectedCid))
      return yield* new RepositoryError({
        operation: "open",
        message: "The repository head has no CAR.",
      });

    return Option.none();
  }

  const { root, blocks } = yield* readArchive(bytes.value, "open");

  if (
    expectedCid !== undefined &&
    !Option.contains(expectedCid, root.toString())
  )
    return yield* new RepositoryError({
      operation: "open",
      message: "The repository CAR root differs from the expected head.",
    });

  const storage = new MemoryBlockstore(blocks);

  const repo = yield* attempt("open", "Could not load the repo snapshot.", () =>
    Repo.load(storage, root),
  );

  if (repo.did !== did)
    return yield* new RepositoryError({
      operation: "open",
      message: "The repository CAR belongs to a different account.",
    });

  return Option.some({ storage, repo });
});

/** @internal */
export const open = Effect.fn("SignedRepo.open")(function* (
  ...[did, bytes, expectedCid]: Parameters<Operations["open"]>
): Effect.fn.Return<Snapshot, RepositoryError> {
  const snapshot = yield* load(did, bytes, expectedCid);

  return repositoryView(did, snapshot);
});

function repositoryView(did: string, current: Option.Option<Opened>): Snapshot {
  const head = Option.map(current, ({ repo }) => ({
    cid: repo.cid,
    rev: repo.commit.rev,
    data: repo.commit.data,
  }));

  const getRecord = Effect.fn("SignedRepo.getRecord")(function* (
    collection: string,
    rkey: string,
    pin?: string,
  ) {
    if (Option.isNone(current)) return Option.none();

    const path = `${collection}/${rkey}`;

    const cid = yield* attempt("read", "Could not look up the record.", () =>
      current.value.repo.data.get(path),
    );

    if (cid === null || (pin !== undefined && pin !== cid.toString()))
      return Option.none();

    return Option.some(yield* readRecord(current.value.storage, path, cid));
  });

  const listRecords = Effect.fn("SignedRepo.listRecords")(function* (
    collection: string,
    limit: number,
    cursor?: string,
    reverse = false,
  ) {
    if (Option.isNone(current)) return { records: [] };

    const prefix = `${collection}/`;
    const end = `${prefix}\x7f`;
    const bound = cursor === undefined ? undefined : prefix + cursor;
    const { data } = current.value.repo;

    // The reference MST only walks forward. For descending pages, take the
    // final keys in range before reading any record blocks.
    const leaves = yield* attempt(
      "read",
      "Could not enumerate the collection.",
      () =>
        reverse
          ? data.list(limit + 1, bound ?? prefix, end)
          : data.list(
              undefined,
              prefix,
              bound !== undefined && bound < end ? bound : end,
            ),
    );

    const ordered = reverse
      ? leaves
      : Arr.reverse(Arr.takeRight(leaves, limit + 1));

    const records = yield* Effect.forEach(
      Arr.take(ordered, limit),
      ({ key, value }) => readRecord(current.value.storage, key, value),
    );

    const last = ordered[limit - 1];

    return last && ordered.length > limit
      ? { records, cursor: Text.slice(last.key, prefix.length) }
      : { records };
  });

  return {
    head,
    getRecord,
    listRecords,
    stageCreate: Effect.fn("SignedRepo.stageCreate")(
      function* (key, collection, rkey, record) {
        const target = yield* locate(current, collection, rkey);

        if (target.cid !== null)
          return yield* new RecordAlreadyExists({ path: target.path });

        const { snapshot, diff, repo } = yield* stage(did, current, key, {
          action: WriteOpAction.Create,
          collection: target.collection,
          rkey,
          record: yield* writableRecord(record),
        });

        const cid = yield* writtenCid(repo, target.path);

        return {
          snapshot,
          diff: {
            ...diff,
            ops: [{ action: "create" as const, path: target.path, cid }],
          },
          recordCid: cid,
        };
      },
    ),
    stageUpdate: Effect.fn("SignedRepo.stageUpdate")(
      function* (key, collection, rkey, record) {
        const target = yield* locate(current, collection, rkey);

        if (target.cid === null)
          return yield* new RecordNotFound({ path: target.path });

        const { snapshot, diff, repo } = yield* stage(did, current, key, {
          action: WriteOpAction.Update,
          collection: target.collection,
          rkey,
          record: yield* writableRecord(record),
        });

        const cid = yield* writtenCid(repo, target.path);

        const ops: ReadonlyArray<RecordOperation> = cid.equals(target.cid)
          ? []
          : [{ action: "update", path: target.path, cid, prev: target.cid }];

        return { snapshot, diff: { ...diff, ops }, recordCid: cid };
      },
    ),
    stageDelete: Effect.fn("SignedRepo.stageDelete")(
      function* (key, collection, rkey) {
        const target = yield* locate(current, collection, rkey);

        if (target.cid === null) return Option.none();

        const { snapshot, diff } = yield* stage(did, current, key, {
          action: WriteOpAction.Delete,
          collection: target.collection,
          rkey,
        });

        return Option.some({
          snapshot,
          diff: {
            ...diff,
            ops: [
              {
                action: "delete" as const,
                path: target.path,
                cid: null,
                prev: target.cid,
              },
            ],
          },
        });
      },
    ),
  };
}

const locate = Effect.fnUntraced(function* (
  current: Option.Option<Opened>,
  collection: string,
  rkey: string,
) {
  if (!isCollection(collection) || !isRecordKey(rkey))
    return yield* new RepositoryError({
      operation: "stage",
      message: "Invalid collection or record key.",
    });

  const path = `${collection}/${rkey}`;

  const cid = Option.isNone(current)
    ? null
    : yield* attempt("stage", "Could not check the record key.", () =>
        current.value.repo.data.get(path),
      );

  return { path, cid, collection };
});

const invalidRecord = (cause: unknown) =>
  new RepositoryError({
    operation: "stage",
    message: "Expected an AT Protocol record.",
    cause,
  });

// The peer accepts signed 64-bit integers even though its LexMap type
// omits bigint. After checking every value, require a map at the root.
const writableRecord = (record: RecordInput) =>
  prepareRecordValue(record).pipe(
    Effect.mapError(invalidRecord),
    Effect.filterOrFail(
      (value): value is typeof value & Reference.RecordCreateOp["record"] =>
        isMap(value),
      invalidRecord,
    ),
  );

const stage = Effect.fnUntraced(function* (
  did: string,
  current: Option.Option<Opened>,
  key: SigningKey,
  write: Reference.RecordWriteOp,
) {
  const message = "Could not sign the repository commit.";
  let update: Reference.CommitData;

  if (Option.isSome(current)) {
    update = yield* attempt("stage", message, () =>
      current.value.repo.formatCommit(write, key),
    );
  } else {
    if (write.action !== WriteOpAction.Create)
      return yield* new RepositoryError({
        operation: "stage",
        message: "The repository has no head.",
      });

    update = yield* attempt("stage", message, () =>
      Repo.formatInitCommit(new MemoryBlockstore(), did, key, [write]),
    );
  }

  const blocks = yield* exportCar("stage", update.cid, update.relevantBlocks);

  if (blocks.byteLength > maxDiffBytes)
    return yield* new RepositoryError({
      operation: "stage",
      message: "The repository diff exceeds the commit event size limit.",
    });

  const { repo, snapshot } = yield* applyCommit("stage", current, update);

  const head = Option.getOrUndefined(current)?.repo.commit;

  const diff: Omit<RepoDiff, "ops"> = {
    repo: did,
    commit: repo.cid,
    rev: repo.commit.rev,
    since: head?.rev ?? null,
    blocks,
  };

  return {
    snapshot,
    repo,
    diff: head === undefined ? diff : { ...diff, prevData: head.data },
  };
});

const writtenCid = Effect.fnUntraced(function* (
  repo: Reference.Repo,
  path: string,
) {
  const cid = yield* attempt(
    "stage",
    "Could not look up the staged record.",
    () => repo.data.get(path),
  );

  if (cid === null)
    return yield* new RepositoryError({
      operation: "stage",
      message: "The written record has no CID.",
    });

  return cid;
});

const applyCommit = Effect.fnUntraced(function* (
  operation: "stage" | "verify",
  current: Option.Option<Opened>,
  update: Reference.CommitData,
) {
  const storage = new MemoryBlockstore(
    Option.getOrUndefined(current)?.storage.blocks,
  );

  // Keep the old blocks until traversal. Two paths can share a record CID
  // even when the MST diff reports that CID removed from one path.
  storage.blocks.addBlocks(update.newBlocks);
  const commit = storage.blocks.get(update.cid);

  if (commit === undefined)
    return yield* new RepositoryError({
      operation,
      message: "The repository commit block is missing.",
    });

  const repo = yield* attempt(
    operation,
    "Could not load the committed repository.",
    () => Repo.load(storage, update.cid),
  );

  const blocks = yield* attempt(
    operation,
    "Could not read the committed repository tree.",
    () => BlockMap.from(repo.data.carBlockStream()),
  );

  blocks.set(update.cid, commit);

  return { repo, snapshot: yield* exportCar(operation, update.cid, blocks) };
});

const describeWrite = (
  write: Reference.RecordWriteDescript,
): RecordOperation => {
  const path = `${write.collection}/${write.rkey}`;

  if (write.action === WriteOpAction.Create)
    return { action: "create", path, cid: write.cid };

  if (write.action === WriteOpAction.Update)
    return { action: "update", path, cid: write.cid, prev: write.prev };

  return { action: "delete", path, cid: null, prev: write.cid };
};

function matchesCid(actual: LexCbor.CidLink, expected: LexCbor.CidLink) {
  return isDaslCid(actual) && equivalent(actual, expected);
}

function matchesPrevious(
  actual: RepoDiff["prevData"],
  expected: RepoDiff["prevData"],
) {
  return expected === undefined
    ? actual === undefined
    : actual !== undefined && matchesCid(actual, expected);
}

/** @internal */
export const verify = Effect.fn("SignedRepo.verify")(function* (
  ...[did, signingKey, snapshot, event]: Parameters<Operations["verify"]>
) {
  if (event.repo !== did)
    return yield* new RepositoryError({
      operation: "verify",
      message: "The update belongs to a different repository.",
    });

  if (event.blocks.byteLength > maxDiffBytes)
    return yield* new RepositoryError({
      operation: "verify",
      message: "The commit event exceeds the CAR diff limit.",
    });

  const current = yield* load(did, snapshot);
  const previousRepo = Option.getOrUndefined(current)?.repo;
  const head = previousRepo?.commit;

  if (
    event.since !== (head?.rev ?? null) ||
    !matchesPrevious(event.prevData, head?.data)
  )
    return yield* new RepositoryError({
      operation: "verify",
      reason: "continuity",
      message: "The update does not continue the verified repo head.",
    });

  const { root, blocks } = yield* readArchive(event.blocks, "verify");

  const diff = yield* attempt(
    "verify",
    "Could not verify the signed repo diff.",
    () => verifyDiff(previousRepo ?? null, blocks, root, did, signingKey),
  );

  if (
    !matchesCid(event.commit, diff.commit.cid) ||
    diff.commit.rev !== event.rev ||
    (head && event.rev <= head.rev)
  )
    return yield* new RepositoryError({
      operation: "verify",
      message:
        "The event CID or revision does not match a newer verified commit.",
    });

  const advertised = new Map(
    Arr.map(event.ops, (op) => [op.path, op] as const),
  );

  const matches =
    advertised.size === event.ops.length &&
    advertised.size === diff.writes.length &&
    Arr.every(diff.writes, (write) => {
      const verified = describeWrite(write);
      const operation = advertised.get(verified.path);

      return (
        operation?.action === verified.action &&
        (verified.cid === null
          ? operation.cid === null
          : operation.cid !== null &&
            matchesCid(operation.cid, verified.cid) &&
            blocks.has(verified.cid)) &&
        (operation.action === "create" ||
          operation.prev === undefined ||
          (verified.action !== "create" &&
            matchesPrevious(operation.prev, verified.prev)))
      );
    });

  if (!matches)
    return yield* new RepositoryError({
      operation: "verify",
      message: "The event operations do not match the verified repo diff.",
    });

  const next = yield* applyCommit("verify", current, diff.commit);

  return next.snapshot;
});

/** @internal */
export const recover = Effect.fn("SignedRepo.recover")(function* (
  ...[did, signingKey, previous, snapshot]: Parameters<Operations["recover"]>
): Effect.fn.Return<RecoveredSnapshot, RepositoryError> {
  const current = yield* load(did, previous);
  const previousRepo = Option.getOrUndefined(current)?.repo;
  const head = previousRepo?.commit;
  const { root, blocks } = yield* readArchive(snapshot, "verify");

  // Verify complete tree reachability without borrowing blocks from the old snapshot.
  yield* attempt(
    "verify",
    "Could not verify the full repository snapshot.",
    () => verifyRepo(blocks, root, did, signingKey),
  );

  const update = yield* attempt(
    "verify",
    "Could not derive the repository transition.",
    () => verifyDiff(previousRepo ?? null, blocks, root, did, signingKey),
  );

  if (!isTid(update.commit.rev))
    return yield* new RepositoryError({
      operation: "verify",
      message: "The recovery snapshot revision is not a TID.",
    });

  if (head !== undefined && update.commit.rev <= head.rev)
    return yield* new RepositoryError({
      operation: "verify",
      message: "The recovery snapshot does not advance the verified revision.",
    });

  if (update.writes.length > 200)
    return yield* new RepositoryError({
      operation: "verify",
      message: "The recovery transition exceeds the commit operation limit.",
    });

  const ops = Arr.map(update.writes, describeWrite);

  yield* Effect.forEach(
    ops,
    (op) =>
      Effect.gen(function* () {
        if (op.cid === null) return undefined;
        const bytes = blocks.get(op.cid);

        if (bytes === undefined)
          return yield* new RepositoryError({
            operation: "verify",
            message: "The recovery snapshot is missing a record block.",
          });

        update.commit.relevantBlocks.set(op.cid, bytes);

        return undefined;
      }),
    { discard: true },
  );

  const car = yield* exportCar(
    "verify",
    update.commit.cid,
    update.commit.relevantBlocks,
  );

  if (car.byteLength > maxDiffBytes)
    return yield* new RepositoryError({
      operation: "verify",
      message: "The recovery diff exceeds the commit event size limit.",
    });

  const diff: RepoDiff = {
    repo: did,
    commit: update.commit.cid,
    rev: update.commit.rev,
    since: head?.rev ?? null,
    ops,
    blocks: car,
  };

  return {
    snapshot,
    diff: head === undefined ? diff : { ...diff, prevData: head.data },
  };
});
