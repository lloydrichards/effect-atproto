import type * as Reference from "@atproto/repo";
import { prepareWrite } from "./cbor.js";
import { isMap } from "./dataModel.js";
import {
  equivalent,
  isCidForBytes,
  isCborCid,
  isDaslCid,
  type CborCid,
} from "./cid.js";
import {
  Array as Arr,
  ByteSize,
  Data,
  Effect,
  Cause,
  Exit,
  FiberHandle,
  FiberSet,
  Option,
  Predicate,
  Schema,
  Scope,
  String as Text,
} from "effect";
import * as Car from "../Car.js";
import * as LexCbor from "../LexCbor.js";
import { Did, Nsid, RecordKey, Tid } from "../Syntax.js";

import { Signer, SigningReason, SigningError } from "../SignedRepo.js";
import type {
  BlockView,
  RecordOperation,
  RecordWrite,
  RecordInput,
  Repository,
  RecoveredSnapshot,
  RepoDiff,
  Head,
  Snapshot,
} from "../SignedRepo.js";
import {
  DuplicatePath,
  RecordAlreadyExists,
  RecordNotFound,
  RepositoryError,
  VerificationError,
} from "../SignedRepoErrors.js";

// Resolve the optional peer at runtime so clients can bundle the SDK without it.
const referencePackage = "@atproto/repo";

// SAFETY: The runtime module name matches the exact peer used for these types.
const {
  BlockMap,
  MemoryBlockstore,
  Repo,
  RepoVerificationError,
  verifyDiff,
  verifyRepo,
  WriteOpAction,
} = (await import(/* @vite-ignore */ referencePackage)) as typeof Reference;

const maxRecordBytes = ByteSize.toNumberUnsafe(ByteSize.megabytes(1));
const maxDiffBytes = ByteSize.toNumberUnsafe(ByteSize.megabytes(2));
const isNsid = Schema.is(Nsid);

const isCollection = (
  value: string,
): value is `${string}.${string}.${string}` => isNsid(value);

const isRecordKey = Schema.is(RecordKey);
const isTid = Schema.is(Tid);
const isLink = Schema.is(LexCbor.CidLink);

const invalidLink = (operation: RepositoryError["operation"]) =>
  new RepositoryError({
    operation,
    message: "The repository contains an invalid CID.",
  });

const decodeHead = Schema.decodeUnknownEffect(
  Schema.Struct({
    cid: LexCbor.CidLink,
    rev: Tid,
    data: LexCbor.CidLink,
  }),
);

const readHead = (
  repo: Reference.Repo,
  operation: RepositoryError["operation"],
) =>
  decodeHead({
    cid: repo.cid,
    rev: repo.commit.rev,
    data: repo.commit.data,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new RepositoryError({
          operation,
          message: "Invalid repository head.",
          cause,
        }),
    ),
  );

const attempt = <A>(
  operation: RepositoryError["operation"],
  message: string,
  run: () => PromiseLike<A>,
) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new RepositoryError({ operation, message, cause }),
  });

const isRepoBlock = (block: {
  readonly cid: LexCbor.CidLinkInput;
  readonly bytes: Uint8Array;
}): block is Car.Block & { readonly cid: CborCid } =>
  isLink(block.cid) && isCborCid(block.cid);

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
  root: LexCbor.CidLinkInput,
  blocks: Reference.BlockMap,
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
  cid: LexCbor.CidLinkInput,
) {
  if (!isLink(cid)) return yield* invalidLink("read");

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
  readonly head: Head;
  readonly repo: Reference.Repo;
  readonly storage: Reference.MemoryBlockstore;
};

type Operations = typeof Repository.Service;

const load = Effect.fnUntraced(function* ({
  did,
  bytes,
  expectedCid,
}: Parameters<Operations["open"]>[0]): Effect.fn.Return<
  Option.Option<Opened>,
  RepositoryError
> {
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
    !Option.exists(expectedCid, (cid) => cid === root.toString())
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

  return Option.some({ storage, repo, head: yield* readHead(repo, "open") });
});

/** @internal */
export const open = Effect.fn("SignedRepo.open")(function* (
  options: Parameters<Operations["open"]>[0],
): Effect.fn.Return<Snapshot, RepositoryError> {
  const { did, bytes, expectedCid } = options;

  const snapshot = yield* load(
    expectedCid === undefined ? { did, bytes } : { did, bytes, expectedCid },
  );

  return repositoryView(did, snapshot);
});

// The peer reads the commit and MST nodes through getBytes. Cache only
// verified blocks for this scope, never across heads or accounts.
type PeerCid = Parameters<Reference.MemoryBlockstore["getBytes"]>[0];

class LocalBlocks extends MemoryBlockstore {
  constructor(
    private readonly lookup: (
      cid: PeerCid,
    ) => ReturnType<Reference.MemoryBlockstore["getBytes"]>,
  ) {
    super();
  }

  override getBytes(cid: PeerCid) {
    const cached = this.blocks.get(cid);

    if (cached) return super.getBytes(cid);

    return this.lookup(cid).then((bytes) => {
      if (bytes !== null) this.blocks.set(cid, bytes);

      return bytes;
    });
  }

  override has(cid: PeerCid) {
    return this.getBytes(cid).then((bytes) => bytes !== null);
  }
}

const readLocal = Effect.fnUntraced(function* (
  get: Parameters<Operations["openBlocks"]>[0]["get"],
  cid: PeerCid,
) {
  if (!isLink(cid) || !isCborCid(cid)) return yield* invalidLink("read");
  const bytes = yield* get(cid);

  if (Option.isNone(bytes)) return null;

  const valid = yield* isCidForBytes(cid, bytes.value).pipe(
    Effect.mapError(
      (cause) =>
        new RepositoryError({
          operation: "read",
          message: "Could not hash a stored block.",
          cause,
        }),
    ),
  );

  if (!valid)
    return yield* new RepositoryError({
      operation: "read",
      message: "Stored bytes do not match their CID.",
    });

  return bytes.value;
});

// Preserve the Effect cause before the peer turns it into a Promise rejection.
// Register first so the callback fibers finish before checking cleanup defects.
const callbackFailure = Effect.fnUntraced(function* <E>() {
  let failure = Option.none<Cause.Cause<E>>();

  yield* Effect.addFinalizer((exit) => {
    if (
      Exit.isFailure(exit) &&
      Cause.hasInterruptsOnly(exit.cause) &&
      Option.isSome(failure) &&
      Cause.hasDies(failure.value)
    )
      return Effect.failCause(
        Cause.fromReasons(Arr.filter(failure.value.reasons, Cause.isDieReason)),
      );

    return Effect.void;
  });

  const capture = <A>(callback: () => Effect.Effect<A, E>) =>
    Effect.suspend(callback).pipe(
      Effect.onError((cause) =>
        Effect.sync(() => {
          failure = Option.some(cause);
        }),
      ),
    );

  const restore = <E2>(error: E2): Effect.Effect<never, E | E2> =>
    Option.isSome(failure)
      ? Effect.failCause(failure.value)
      : Effect.fail(error);

  return { capture, restore };
});

const loadLocal = Effect.fnUntraced(function* (
  { did, root, get }: Parameters<Operations["openBlocks"]>[0],
  cache: Reference.BlockMap,
  capture: <A>(
    callback: () => Effect.Effect<A, RepositoryError>,
  ) => Effect.Effect<A, RepositoryError>,
) {
  if (Option.isNone(root)) return Option.none();

  const cid = root.value;

  if (!isCborCid(cid)) return yield* invalidLink("open");

  const run = yield* FiberSet.makeRuntimePromise();
  const lookup = (link: LexCbor.CidLink) => capture(() => get(link));

  const storage = new LocalBlocks((link) => run(readLocal(lookup, link)));
  storage.blocks = cache;

  const repo = yield* attempt("open", "Could not load the stored commit.", () =>
    Repo.load(storage, cid),
  );

  if (repo.did !== did)
    return yield* new RepositoryError({
      operation: "open",
      message: "The stored commit belongs to another account.",
    });

  return Option.some({ storage, repo, head: yield* readHead(repo, "open") });
});

/** @internal */
export const openBlocks = Effect.fn("SignedRepo.openBlocks")(function* (
  options: Parameters<Operations["openBlocks"]>[0],
) {
  const { did } = options;
  const owner = yield* Effect.scope;
  const cache = new BlockMap();

  // The peer retains its storage. Share verified bytes, but keep each call's
  // callback fibers in a separate scope so concurrent reads cancel independently.
  const withView = Effect.fnUntraced(function* <A, E, R>(
    use: (current: Option.Option<Opened>) => Effect.Effect<A, E, R>,
  ) {
    const scope = yield* Scope.fork(owner);

    if (Predicate.isTagged(scope.state, "Closed"))
      return yield* Effect.interrupt;

    return yield* Effect.gen(function* () {
      const bridge = yield* callbackFailure<RepositoryError>();

      return yield* loadLocal(options, cache, bridge.capture).pipe(
        Effect.flatMap(use),
        Effect.catch((error) => bridge.restore(error)),
      );
    }).pipe(Scope.use(scope));
  });

  const head = yield* withView((current) =>
    Effect.succeed(Option.map(current, (opened) => opened.head)),
  );

  return {
    head,
    getRecord: (target) => withView((current) => recordReader(current)(target)),
    recordIndex: withView((current) =>
      Effect.gen(function* () {
        if (Option.isNone(current)) return [];

        const leaves = yield* attempt(
          "read",
          "Could not enumerate the record index.",
          () => current.value.repo.data.list(),
        );

        return yield* Effect.forEach(leaves, ({ key, value }) =>
          isLink(value)
            ? Effect.succeed({ path: key, cid: value })
            : invalidLink("read"),
        );
      }),
    ),
    stageWrites: Effect.fn("SignedRepo.stageBlocks")(({ writes }) =>
      withView((current) => stageBlocks(did, current, writes)),
    ),
  } satisfies BlockView;
});

const stageBlocks = Effect.fnUntraced(function* (
  did: string,
  current: Option.Option<Opened>,
  writes: Arr.NonEmptyReadonlyArray<RecordWrite>,
) {
  const prepared = yield* prepareBatch(current, writes);

  const update = yield* formatCommit(
    did,
    current,
    Arr.map(prepared, (item) => item.write),
  );

  const blocks = new BlockMap(update.newBlocks);
  blocks.addBlocks(update.relevantBlocks);

  const repo = yield* attempt("stage", "Could not load the staged proof.", () =>
    Repo.load(new MemoryBlockstore(blocks), update.cid),
  );

  const batch = yield* describeBatch({
    did,
    current,
    prepared,
    update,
    repo,
    blocks,
  });

  const added = Arr.fromIterable(update.newBlocks);
  const removed = Arr.fromIterable(update.removedCids);

  if (!Arr.every(added, isRepoBlock) || !Arr.every(removed, isLink))
    return yield* invalidLink("stage");

  return { ...batch, added, removed };
});

const maxOperations = 200;

function captureWrite(input: RecordWrite): RecordWrite {
  const { action, collection, rkey } = input;

  return action === "delete"
    ? { action, collection, rkey }
    : { action, collection, rkey, record: input.record };
}

const recordReader = (current: Option.Option<Opened>): Snapshot["getRecord"] =>
  Effect.fn("SignedRepo.getRecord")(function* ({
    collection,
    rkey,
    cid: pin,
  }: Parameters<Snapshot["getRecord"]>[0]) {
    if (Option.isNone(current)) return Option.none();

    const path = `${collection}/${rkey}`;

    const cid = yield* attempt("read", "Could not look up the record.", () =>
      current.value.repo.data.get(path),
    );

    if (cid === null || (pin !== undefined && pin !== cid.toString()))
      return Option.none();

    return Option.some(yield* readRecord(current.value.storage, path, cid));
  });

const prepareBatch = Effect.fnUntraced(function* (
  current: Option.Option<Opened>,
  requests: Arr.NonEmptyReadonlyArray<RecordWrite>,
) {
  const writes = Arr.map(requests, captureWrite);

  if (writes.length === 0 || writes.length > maxOperations)
    return yield* new RepositoryError({
      operation: "stage",
      message: "Expected between 1 and 200 record writes.",
    });

  const paths = new Set<string>();

  return yield* Effect.forEach(writes, (input) =>
    Effect.gen(function* () {
      const target = yield* locate(current, input.collection, input.rkey);
      const { path, cid } = target;

      if (paths.has(path)) return yield* new DuplicatePath({ path });

      if (input.action === "create" && cid !== null)
        return yield* new RecordAlreadyExists({ path });

      if (input.action === "update" && cid === null)
        return yield* new RecordNotFound({ path });

      paths.add(path);

      if (input.action === "delete") {
        if (cid === null) return yield* new RecordNotFound({ path });

        return deletion(target, cid);
      }

      return yield* put(target, input.record);
    }),
  );
});

function repositoryView(did: string, current: Option.Option<Opened>): Snapshot {
  const head = Option.map(current, (opened) => opened.head);

  const getRecord = recordReader(current);

  const listRecords = Effect.fn("SignedRepo.listRecords")(function* ({
    collection,
    limit,
    cursor,
    reverse = false,
  }: Parameters<Snapshot["listRecords"]>[0]) {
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
    stageWrites: Effect.fn("SignedRepo.stageWrites")(function* ({
      writes: requests,
    }) {
      const prepared = yield* prepareBatch(current, requests);

      return yield* stage(did, current, prepared);
    }),
    stageCreate: Effect.fn("SignedRepo.stageCreate")(function* ({
      collection,
      rkey,
      record,
    }) {
      const target = yield* locate(current, collection, rkey);

      if (target.cid !== null)
        return yield* new RecordAlreadyExists({ path: target.path });

      const { snapshot, diff, results } = yield* stage(did, current, [
        yield* put(target, record),
      ]);

      const [created] = results;

      if (created.action !== "create") return yield* missingRecord();

      return {
        snapshot,
        diff: { ...diff, ops: [created] },
        recordCid: created.cid,
      };
    }),
    stageUpdate: Effect.fn("SignedRepo.stageUpdate")(function* ({
      collection,
      rkey,
      record,
    }) {
      const target = yield* locate(current, collection, rkey);

      if (target.cid === null)
        return yield* new RecordNotFound({ path: target.path });

      const { snapshot, diff, results } = yield* stage(did, current, [
        yield* put(target, record),
      ]);

      const [updated] = results;

      if (updated.action !== "update") return yield* missingRecord();

      return { snapshot, diff, recordCid: updated.cid };
    }),
    stageDelete: Effect.fn("SignedRepo.stageDelete")(function* ({
      collection,
      rkey,
    }) {
      const target = yield* locate(current, collection, rkey);

      if (target.cid === null) return Option.none();

      const { snapshot, diff } = yield* stage(did, current, [
        deletion(target, target.cid),
      ]);

      return Option.some({ snapshot, diff });
    }),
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

  if (cid !== null && !isLink(cid)) return yield* invalidLink("stage");

  return { path, cid, collection, rkey };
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
  prepareWrite(record).pipe(
    Effect.mapError(invalidRecord),
    Effect.filterOrFail(
      (value): value is typeof value & Reference.RecordCreateOp["record"] =>
        isMap(value),
      invalidRecord,
    ),
  );

type Target = Effect.Success<ReturnType<typeof locate>>;

const put = Effect.fnUntraced(function* (
  { collection, rkey, path, cid: prev }: Target,
  record: RecordInput,
) {
  const write: Reference.RecordWriteOp = {
    action: prev === null ? WriteOpAction.Create : WriteOpAction.Update,
    collection,
    rkey,
    record: yield* writableRecord(record),
  };

  return { write, path, prev };
});

const deletion = (
  { collection, rkey, path }: Target,
  prev: LexCbor.CidLink,
) => ({
  write: { action: WriteOpAction.Delete, collection, rkey } as const,
  path,
  prev,
});

const missingRecord = () =>
  new RepositoryError({
    operation: "stage",
    message: "The written record has no CID.",
  });

type Pending =
  | Effect.Success<ReturnType<typeof put>>
  | ReturnType<typeof deletion>;

// The peer awaits a Promise. The scoped handle owns the callback fiber and
// waits for its finalizers. Preserve the original Cause before Promise rejection
// squashes it, including defects and interruption from a custom signer.
const formatCommit = Effect.fnUntraced(function* (
  did: string,
  current: Option.Option<Opened>,
  writes: ReadonlyArray<Reference.RecordWriteOp>,
) {
  const signer = yield* Signer;

  if (signer.accountDid !== did)
    return yield* new SigningError({
      reason: SigningReason.AccountMismatch({
        expected: did,
        actual: signer.accountDid,
      }),
    });

  const bridge = yield* callbackFailure<SigningError>();
  const run = yield* FiberHandle.makeRuntimePromise();

  const key = {
    did: () => signer.keyDid,
    jwtAlg: signer.jwtAlg,
    sign: (bytes: Uint8Array) => run(bridge.capture(() => signer.sign(bytes))),
  };

  const message = "Could not format the repository commit.";

  const formatted = Option.match(current, {
    onSome: ({ repo }) =>
      attempt("stage", message, () => repo.formatCommit([...writes], key)),
    onNone: () => {
      const creates = Arr.filter(
        writes,
        (op) => op.action === WriteOpAction.Create,
      );

      if (creates.length !== writes.length)
        return Effect.fail(
          new RepositoryError({
            operation: "stage",
            message: "The repository has no head.",
          }),
        );

      return attempt("stage", message, () =>
        Repo.formatInitCommit(new MemoryBlockstore(), did, key, creates),
      );
    },
  });

  return yield* formatted.pipe(Effect.catch((error) => bridge.restore(error)));
}, Effect.scoped);

const stage = Effect.fnUntraced(function* (
  did: string,
  current: Option.Option<Opened>,
  prepared: Arr.NonEmptyReadonlyArray<Pending>,
) {
  const writes = Arr.map(prepared, (item) => item.write);
  const update = yield* formatCommit(did, current, writes);

  const { repo, snapshot, blocks } = yield* applyCommit(
    "stage",
    current,
    update,
  );

  const batch = yield* describeBatch({
    did,
    current,
    prepared,
    update,
    repo,
    blocks,
  });

  return { snapshot, ...batch };
});

const describeBatch = Effect.fnUntraced(function* ({
  did,
  current,
  prepared,
  update,
  repo,
  blocks,
}: {
  readonly did: string;
  readonly current: Option.Option<Opened>;
  readonly prepared: Arr.NonEmptyReadonlyArray<Pending>;
  readonly update: Reference.CommitData;
  readonly repo: Reference.Repo;
  readonly blocks: Reference.BlockMap;
}) {
  const results = yield* Effect.forEach(prepared, ({ path, prev, write }) =>
    Effect.gen(function* (): Effect.fn.Return<
      RecordOperation,
      RepositoryError
    > {
      if (write.action === WriteOpAction.Delete && prev !== null)
        return { action: "delete", path, cid: null, prev };

      const cid = yield* attempt(
        "stage",
        "Could not look up the staged record.",
        () => repo.data.get(path),
      );

      if (cid === null) return yield* missingRecord();

      if (!isLink(cid)) return yield* invalidLink("stage");

      return prev === null
        ? { action: "create", path, cid }
        : { action: "update", path, cid, prev };
    }),
  );

  const ops = Arr.filter(
    results,
    (op) => op.action !== "update" || !op.prev?.equals(op.cid),
  );

  // Moves within a commit can reuse an existing leaf absent from newBlocks.
  yield* Effect.forEach(
    ops,
    (op) =>
      op.cid !== null && !blocks.has(op.cid) && Option.isSome(current)
        ? readRecord(current.value.storage, op.path, op.cid).pipe(
            Effect.map(({ cid, bytes }) => blocks.set(cid, bytes)),
          )
        : Effect.void,
    { discard: true },
  );

  const car = yield* eventCar("stage", update, blocks, ops);

  const head = Option.getOrUndefined(current)?.head;
  const next = yield* readHead(repo, "stage");

  const diff: RepoDiff = {
    repo: did,
    commit: next.cid,
    rev: next.rev,
    since: head?.rev ?? null,
    blocks: car,
    ops,
  };

  return {
    results,
    diff: head === undefined ? diff : { ...diff, prevData: head.data },
  };
});

// A record moved to another key can be absent from the MST's new blocks.
// Every advertised create and update needs its bytes in the event itself.
const eventCar = Effect.fnUntraced(function* (
  operation: "stage" | "verify",
  commit: Reference.CommitData,
  blocks: Reference.BlockMap,
  ops: ReadonlyArray<RecordOperation>,
) {
  yield* Effect.forEach(
    ops,
    ({ cid }) => {
      if (cid === null) return Effect.void;

      const bytes = blocks.get(cid);

      if (bytes === undefined)
        return Effect.fail(
          new RepositoryError({
            operation,
            message: "The snapshot is missing a record block.",
          }),
        );

      if (bytes.byteLength > maxRecordBytes)
        return Effect.fail(
          new RepositoryError({
            operation,
            message: "The record block exceeds the commit event size limit.",
          }),
        );

      commit.relevantBlocks.set(cid, bytes);

      return Effect.void;
    },
    { discard: true },
  );

  const car = yield* exportCar(operation, commit.cid, commit.relevantBlocks);

  if (car.byteLength > maxDiffBytes)
    return yield* new RepositoryError({
      operation,
      message: "The repository diff exceeds the commit event size limit.",
    });

  return car;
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

  return {
    repo,
    blocks,
    snapshot: yield* exportCar(operation, update.cid, blocks),
  };
});

const describeWrite = (
  write: Reference.RecordWriteDescript,
): Effect.Effect<RecordOperation, RepositoryError> => {
  const path = `${write.collection}/${write.rkey}`;
  const { cid } = write;

  if (!isLink(cid)) return Effect.fail(invalidLink("verify"));

  switch (write.action) {
    case WriteOpAction.Create:
      return Effect.succeed({ action: "create", path, cid });
    case WriteOpAction.Update:
      return isLink(write.prev)
        ? Effect.succeed({ action: "update", path, cid, prev: write.prev })
        : Effect.fail(invalidLink("verify"));
    case WriteOpAction.Delete:
      return Effect.succeed({ action: "delete", path, cid: null, prev: cid });
    default:
      return Effect.fail(
        new RepositoryError({
          operation: "verify",
          message: "Unknown repository write action.",
        }),
      );
  }
};

function matchesCid(actual: LexCbor.CidLink, expected: LexCbor.CidLinkInput) {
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

const reasons = Data.taggedEnum<VerificationError["reason"]>();
const isVerificationError = Schema.is(Schema.instanceOf(RepoVerificationError));

const decodeSigner = Schema.decodeOption(
  LexCbor.from(Schema.Struct({ did: Did })),
);

const readUpdate = (bytes: Uint8Array) =>
  readArchive(bytes, "verify").pipe(
    Effect.mapError(
      (cause) =>
        new VerificationError({
          reason: reasons.InvalidData(),
          message: cause.message,
          cause,
        }),
    ),
  );

function verifyWithPeer<A>(
  did: string,
  { root, blocks }: Effect.Success<ReturnType<typeof readUpdate>>,
  message: string,
  run: () => PromiseLike<A>,
) {
  return attempt("verify", message, run).pipe(
    Effect.mapError((failure) => {
      if (!isVerificationError(failure.cause)) return failure;

      // The peer uses one error for a wrong DID and a signature mismatch.
      // Only the latter can justify refreshing the account's signing key.
      const signer = Option.flatMap(
        Option.fromNullishOr(blocks.get(root)),
        decodeSigner,
      );

      return new VerificationError({
        reason:
          Option.isSome(signer) && signer.value.did === did
            ? reasons.SignatureMismatch()
            : reasons.InvalidData(),
        message,
        cause: failure.cause,
      });
    }),
  );
}

/** @internal */
export const verify = Effect.fn("SignedRepo.verify")(function* ({
  did,
  signingKey,
  previous,
  event,
}: Parameters<Operations["verify"]>[0]) {
  if (event.repo !== did)
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message: "The update belongs to a different repository.",
    });

  const { ops } = event;
  const operationCount = ops.length;

  if (operationCount > maxOperations)
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message: "The commit event exceeds the operation limit.",
    });

  const advertised = new Map(Arr.map(ops, (op) => [op.path, op] as const));

  if (event.blocks.byteLength > maxDiffBytes)
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message: "The commit event exceeds the CAR diff limit.",
    });

  const current = yield* load({ did, bytes: previous });
  const previousRepo = Option.getOrUndefined(current)?.repo;
  const head = Option.getOrUndefined(current)?.head;

  if (
    event.since !== (head?.rev ?? null) ||
    !matchesPrevious(event.prevData, head?.data)
  )
    return yield* new VerificationError({
      reason: reasons.Continuity(),
      message: "The update does not continue the verified repo head.",
    });

  const archive = yield* readUpdate(event.blocks);
  const { root, blocks } = archive;

  const diff = yield* verifyWithPeer(
    did,
    archive,
    "Could not verify the signed repo diff.",
    () => verifyDiff(previousRepo ?? null, blocks, root, did, signingKey),
  );

  if (
    !matchesCid(event.commit, diff.commit.cid) ||
    diff.commit.rev !== event.rev ||
    (head && event.rev <= head.rev)
  )
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message:
        "The event CID or revision does not match a newer verified commit.",
    });

  const verifiedOps = yield* Effect.forEach(diff.writes, describeWrite);

  const matches =
    advertised.size === operationCount &&
    advertised.size === diff.writes.length &&
    Arr.every(verifiedOps, (verified) => {
      const operation = advertised.get(verified.path);

      const record =
        verified.cid === null ? undefined : blocks.get(verified.cid);

      return (
        operation?.action === verified.action &&
        (verified.cid === null
          ? operation.cid === null
          : operation.cid !== null &&
            matchesCid(operation.cid, verified.cid) &&
            record !== undefined &&
            record.byteLength <= maxRecordBytes) &&
        (operation.action === "create" ||
          operation.prev === undefined ||
          (verified.action !== "create" &&
            matchesPrevious(operation.prev, verified.prev)))
      );
    });

  if (!matches)
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message: "The event operations do not match the verified repo diff.",
    });

  const next = yield* applyCommit("verify", current, diff.commit);

  return next.snapshot;
});

/** @internal */
export const recover = Effect.fn("SignedRepo.recover")(function* ({
  did,
  signingKey,
  previous,
  snapshot,
}: Parameters<Operations["recover"]>[0]): Effect.fn.Return<
  RecoveredSnapshot,
  RepositoryError | VerificationError
> {
  const current = yield* load({ did, bytes: previous });
  const previousRepo = Option.getOrUndefined(current)?.repo;
  const head = Option.getOrUndefined(current)?.head;
  const archive = yield* readUpdate(snapshot);
  const { root, blocks } = archive;

  // Verify complete tree reachability without borrowing blocks from the old snapshot.
  yield* verifyWithPeer(
    did,
    archive,
    "Could not verify the full repository snapshot.",
    () => verifyRepo(blocks, root, did, signingKey),
  );

  const update = yield* verifyWithPeer(
    did,
    archive,
    "Could not derive the repository transition.",
    () => verifyDiff(previousRepo ?? null, blocks, root, did, signingKey),
  );

  if (!isTid(update.commit.rev))
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message: "The recovery snapshot revision is not a TID.",
    });

  if (head !== undefined && update.commit.rev <= head.rev)
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message: "The recovery snapshot does not advance the verified revision.",
    });

  if (update.writes.length > maxOperations)
    return yield* new VerificationError({
      reason: reasons.InvalidData(),
      message: "The recovery transition exceeds the commit operation limit.",
    });

  if (!isLink(update.commit.cid)) return yield* invalidLink("verify");
  const ops = yield* Effect.forEach(update.writes, describeWrite);

  const car = yield* eventCar("verify", update.commit, blocks, ops);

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
