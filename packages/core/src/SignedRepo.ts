/**
 * Read account repository snapshots, stage signed writes on a PDS and
 * verify repository events on a Relay. Open a CAR or read blocks by CID.
 *
 * Install the optional peer `@atproto/repo@0.13.0` for this checkout
 * before providing {@link Repository.layer}. Use {@link Repository.open}
 * for a trusted snapshot, {@link Repository.verify} for the next event
 * and {@link Repository.recover} for a full snapshot after a gap.
 *
 * ## Quickstart
 *
 * **Example** (Read the first page of posts from a stored snapshot)
 *
 * ```ts
 * import { Effect, Option } from "effect";
 * import { SignedRepo, type Syntax } from "effect-atproto";
 *
 * const posts = (did: string, bytes: Uint8Array, head: Syntax.Cid) =>
 *   Effect.gen(function* () {
 *     const repository = yield* SignedRepo.Repository;
 *     const view = yield* repository.open({
 *       did, bytes: Option.some(bytes), expectedCid: Option.some(head),
 *     });
 *     return yield* view.listRecords({ collection: "app.bsky.feed.post", limit: 10 });
 *   }).pipe(Effect.provide(SignedRepo.Repository.layer));
 * ```
 */

import {
  type Array as Arr,
  Context,
  Data,
  Effect,
  Layer,
  type Option,
  Predicate,
  Schema,
  SchemaIssue,
  type Scope,
} from "effect";
import { prepareRecordValue } from "./internal/cbor.js";
import { isMap } from "./internal/dataModel.js";
import type { SigningKey } from "./SigningKey.js";
import type { subscribeRepos } from "./Sync.js";
import * as Syntax from "./Syntax.js";
import type * as Car from "./Car.js";
import type * as LexCbor from "./LexCbor.js";
import {
  BackendUnavailable,
  type DuplicatePath,
  type RecordAlreadyExists,
  type RecordNotFound,
  type RepositoryError,
  type VerificationError,
} from "./SignedRepoErrors.js";

/**
 * Native keypair accepted by {@link Signer.layerFromKeypair}. Supply
 * `did(): string` for the public key DID, `jwtAlg: string` for the
 * algorithm and `sign(bytes: Uint8Array): Promise<Uint8Array>`.
 */
export interface Keypair {
  readonly did: () => string;
  readonly jwtAlg: string;
  readonly sign: SigningKey["sign"];
}

/**
 * Reasons a commit could not be signed. A mismatched account must select
 * another signer. Retry an unavailable provider according to its policy.
 */
export type SigningReason = Data.TaggedEnum<{
  AccountMismatch: { readonly expected: string; readonly actual: Syntax.Did };
  Unavailable: object;
  Rejected: object;
}>;

/**
 * Construct and match a {@link SigningReason} for a custom provider.
 */
export const SigningReason = Data.taggedEnum<SigningReason>();

/**
 * The signing provider could not sign this commit. Inspect `reason._tag`
 * to distinguish an account mismatch, an outage and a rejected request.
 */
export class SigningError extends Data.TaggedError("RepoSigningError")<{
  readonly reason: SigningReason;
}> {}

type SignerSource = Data.TaggedEnum<{
  Provider: { readonly provider: Signer["Service"] };
  Keypair: { readonly accountDid: Syntax.Did; readonly keypair: Keypair };
}>;

const SignerSource = Data.taggedEnum<SignerSource>();

/**
 * Sign canonical commit bytes for one account. Only staging requires this
 * service. Capture provider dependencies and configuration in its layer.
 * Supply a different signer for a later write when rotating keys.
 */
export class Signer extends Context.Service<
  Signer,
  {
    /** The repository account this signer may write. */
    readonly accountDid: Syntax.Did;
    /** The public key DID used to verify signatures. */
    readonly keyDid: Syntax.Did;
    /** The signing algorithm identifier required by the native keypair contract. */
    readonly jwtAlg: string;
    /** Sign one unsigned commit. Keep provider credentials out of errors. */
    readonly sign: (
      bytes: Uint8Array,
    ) => Effect.Effect<Uint8Array, SigningError>;
  }
>()("effect-atproto/SignedRepo/Signer") {
  private static readonly make = Effect.fnUntraced(function* (
    options: SignerSource,
  ) {
    const isProvider = Predicate.isTagged(options, "Provider");

    const accountDid = yield* Schema.decodeEffect(Syntax.Did)(
      isProvider ? options.provider.accountDid : options.accountDid,
    );

    const keyDid = yield* Schema.decodeUnknownEffect(
      Syntax.Did.check(Schema.isPattern(/^did:key:/)),
    )(isProvider ? options.provider.keyDid : options.keypair.did());

    if (isProvider) {
      const { provider } = options;

      return Signer.of({
        accountDid,
        keyDid,
        jwtAlg: provider.jwtAlg,
        sign: provider.sign.bind(provider),
      });
    }

    const { keypair } = options;

    return Signer.of({
      accountDid,
      keyDid,
      jwtAlg: keypair.jwtAlg,
      sign: Effect.fn("Signer.sign")((bytes: Uint8Array) =>
        Effect.callback<Uint8Array, SigningError>((resume) => {
          keypair.sign(bytes).then(
            (signature) => resume(Effect.succeed(signature)),
            () =>
              resume(
                Effect.fail(
                  new SigningError({ reason: SigningReason.Rejected() }),
                ),
              ),
          );
        }),
      ),
    });
  });

  /**
   * Validate an Effect signing provider's account DID and key DID syntax.
   * Build the provider with its own dependencies before binding it here.
   */
  static readonly layer = (provider: Signer["Service"]) =>
    Layer.effect(this, this.make(SignerSource.Provider({ provider })));

  /**
   * Bind a native AT Protocol keypair to one account. The adapter checks
   * DID syntax and the `did:key` method during layer construction.
   * A rejected signing request fails the write. Interrupting the write
   * cannot cancel work already started by the native keypair.
   *
   * **Example** (Provide a native key for a staged write)
   *
   * ```ts
   * import { Effect } from "effect";
   * import { SignedRepo } from "effect-atproto";
   *
   * const stage = (view: SignedRepo.Snapshot, keypair: SignedRepo.Keypair) =>
   *   view.stageDelete({ collection: "app.bsky.actor.profile", rkey: "self" }).pipe(
   *     Effect.provide(SignedRepo.Signer.layerFromKeypair({
   *       accountDid: "did:web:alice.example",
   *       keypair,
   *     })),
   *   );
   * ```
   */
  static readonly layerFromKeypair = ({
    accountDid,
    keypair,
  }: {
    readonly accountDid: Syntax.Did;
    readonly keypair: Keypair;
  }) =>
    Layer.effect(
      this,
      this.make(SignerSource.Keypair({ accountDid, keypair })),
    );
}

/**
 * A native field of a {@link RecordInput}, including nested maps and arrays.
 * Missing fields read as `undefined`. Use `null` for an explicit null value.
 */
export type RecordValue =
  | Exclude<Schema.Json, Schema.JsonArray | Schema.JsonObject>
  | bigint
  | Uint8Array
  | LexCbor.CidLinkInput
  | ReadonlyArray<RecordValue>
  | RecordInput;

/**
 * A native record checked by {@link RecordInput} before a create or update.
 * Each field holds a {@link RecordValue}, such as a string, an integer,
 * bytes, a CID link, an array or a nested map.
 */
export interface RecordInput extends Readonly<
  Partial<Record<string, RecordValue>>
> {
  /** A JSON byte wrapper must be converted to a native Uint8Array. */
  readonly $bytes?: never;
  /** A JSON link wrapper must be converted to a native CID link. */
  readonly $link?: never;
}

/**
 * Validate a native record, including any extension fields kept by
 * {@link Lexicon.collection}. The snapshot checks these values again when
 * staging the write. The collection schema owns its field and `$type` rules.
 *
 * **Gotchas**
 *
 * Use safe integer numbers or signed 64-bit bigints. Pass `Uint8Array` and
 * {@link LexCbor.CidLink} directly. Convert JSON `$bytes` and `$link`
 * wrappers to native values before decoding.
 *
 * **Example** (Check an open record before staging an edit)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon, SignedRepo } from "effect-atproto";
 *
 * const note = Lexicon.collection("com.example.note", {
 *   key: "tid",
 *   fields: { text: Schema.String },
 * });
 * const current = Schema.decodeUnknownSync(note.record)({
 *   $type: note.nsid,
 *   text: "Draft",
 *   extra: { tags: ["review"] },
 * });
 * const edited = Schema.decodeUnknownSync(SignedRepo.RecordInput)({
 *   ...current, text: "Ready",
 * });
 * ```
 */
export const RecordInput: Schema.Codec<RecordInput> =
  Schema.declareConstructor<RecordInput>()(
    [],
    () => (value) =>
      prepareRecordValue(value).pipe(
        Effect.mapError((error) => error.issue),
        Effect.filterOrFail(
          (input): input is typeof input & RecordInput => isMap(input),
          () =>
            new SchemaIssue.InvalidValue({ message: "Expected a record map." }),
        ),
      ),
    { expected: "a native AT Protocol record" },
  );

export {
  BackendUnavailable,
  DuplicatePath,
  RecordAlreadyExists,
  RecordNotFound,
  RepositoryError,
  VerificationError,
} from "./SignedRepoErrors.js";

/**
 * The commit at the root of a {@link Snapshot}. Use `Syntax.Cid.make(head.cid.toString())` to pin the
 * commit when reopening the CAR. The `data` CID points to the root of
 * the Merkle search tree (MST) at revision `rev`.
 */
export interface Head {
  readonly cid: LexCbor.CidLink;
  readonly rev: Syntax.Tid;
  readonly data: LexCbor.CidLink;
}

/**
 * A record stored at a `collection/rkey` path. Treat its CBOR bytes as
 * read-only and use {@link LexCbor.from} with the collection's schema
 * to decode them.
 *
 * **Example** (Decode the text of a stored post)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { LexCbor, type SignedRepo } from "effect-atproto";
 *
 * const post = LexCbor.from(Schema.Struct({
 *   $type: Schema.Literal("app.bsky.feed.post"),
 *   text: Schema.String,
 * }));
 *
 * const decodePost = (record: SignedRepo.StoredRecord) =>
 *   Schema.decodeEffect(post)(record.bytes);
 * ```
 */
export interface StoredRecord extends Car.Block {
  readonly path: string;
}

/**
 * One page of records ordered by record key. Pass the cursor to
 * `listRecords` on the same {@link Snapshot} with the same collection
 * and direction. The last page omits the cursor.
 */
export interface RecordPage {
  readonly records: ReadonlyArray<StoredRecord>;
  readonly cursor?: string;
}

/**
 * One operation for `Snapshot.stageWrites`. Supply a record for a
 * creation or replacement and just the path for a deletion.
 *
 * **Example** (Replace one status and remove another)
 *
 * ```ts
 * import type { Array as Arr } from "effect";
 * import type { SignedRepo } from "effect-atproto";
 *
 * const collection = "dev.lloydrichards.statusphere.status";
 * const writes: Arr.NonEmptyReadonlyArray<SignedRepo.RecordWrite> = [
 *   {
 *     action: "update",
 *     collection,
 *     rkey: "3jui7kd2z2y2e",
 *     record: { $type: collection, status: "😊", createdAt: "2026-12-17T00:00:00Z" },
 *   },
 *   { action: "delete", collection, rkey: "3jui7kd2z2y2f" },
 * ];
 * ```
 */
export type RecordWrite = {
  readonly collection: string;
  readonly rkey: string;
} & (
  | { readonly action: "create" | "update"; readonly record: RecordInput }
  | { readonly action: "delete" }
);

/**
 * A create, update or delete at a record path in a {@link RepoDiff}.
 * Updates and deletes can include the previous record CID in `prev`.
 * A deletion has `cid: null`.
 *
 * **Example** (Read the CID of the affected record)
 *
 * ```ts
 * import type { SignedRepo } from "effect-atproto";
 *
 * const affectedCid = (op: SignedRepo.RecordOperation) =>
 *   op.action === "delete" ? op.prev?.toString() : op.cid.toString();
 * ```
 */
export type RecordOperation =
  | {
      readonly action: "create";
      readonly path: string;
      readonly cid: LexCbor.CidLink;
    }
  | {
      readonly action: "update";
      readonly path: string;
      readonly cid: LexCbor.CidLink;
      readonly prev?: LexCbor.CidLink;
    }
  | {
      readonly action: "delete";
      readonly path: string;
      readonly cid: null;
      readonly prev?: LexCbor.CidLink;
    };

/**
 * The commit metadata and advertised record operations for one
 * repository transition. The `blocks` field holds the incremental CAR
 * rooted at `commit`.
 *
 * **Details**
 *
 * On the first commit, `since` is null and `prevData` is absent. For
 * a continuation, {@link Repository.verify} compares `since` with the
 * previous revision and `prevData` with the previous tree root.
 */
export interface RepoDiff {
  readonly repo: string;
  readonly commit: LexCbor.CidLink;
  readonly rev: Syntax.Tid;
  /** The previous revision, or the protocol's explicit null on the first commit. */
  readonly since: (typeof subscribeRepos.message)["#commit"]["Type"]["since"];
  readonly prevData?: LexCbor.CidLink;
  readonly ops: ReadonlyArray<RecordOperation>;
  readonly blocks: Uint8Array;
}

/**
 * A {@link RepoDiff} containing only create operations. Every operation
 * has a record CID.
 */
export interface CreateDiff extends RepoDiff {
  readonly ops: ReadonlyArray<
    Extract<RecordOperation, { readonly action: "create" }>
  >;
}

/**
 * A staged creation with the new record CID and a {@link CreateDiff}.
 * Use `recordCid` to identify the record and `diff.commit` to identify
 * the repository commit.
 */
export interface StagedCreate extends StagedWrite {
  readonly diff: CreateDiff;
  readonly recordCid: LexCbor.CidLink;
}

/**
 * The full CAR after a write and the incremental {@link RepoDiff}.
 * Persist them together before publishing the change. The original
 * {@link Snapshot} stays unchanged.
 */
export interface StagedWrite {
  readonly snapshot: Uint8Array;
  readonly diff: RepoDiff;
}

/**
 * One commit and the nonempty results of its writes in request order.
 * Unchanged updates still have a result even when the diff has no operations.
 */
export interface StagedBatch extends StagedWrite {
  readonly results: Arr.NonEmptyReadonlyArray<RecordOperation>;
}

/**
 * A staged replacement and the resulting record CID. Replacing a record
 * with identical content produces a commit with an empty operation list.
 */
export interface StagedUpdate extends StagedWrite {
  readonly recordCid: LexCbor.CidLink;
}

/**
 * The verified full CAR from {@link Repository.recover} and a diff
 * describing the net effect of changes since the previous snapshot.
 */
export interface RecoveredSnapshot extends StagedWrite {}

/**
 * An immutable view of one account's repository. Read individual records
 * or pages and stage writes against this view. An empty repository has no
 * head.
 *
 * **Details**
 *
 * Provide {@link Signer} for staging. Reads require no signer.
 * Each staged write returns a separate CAR. To stage another change on
 * top of it, reopen that CAR with {@link Repository.open}. A duplicate
 * create fails with {@link RecordAlreadyExists}, an update of a missing
 * record fails with {@link RecordNotFound}, and deleting a missing
 * record returns `None` without creating a commit.
 *
 * When you pass a record copied with `structuredClone` to `stageCreate`
 * or `stageUpdate`, the writer restores nested {@link LexCbor.CidLink}
 * values before encoding the record. The original copy stays unchanged.
 *
 * **Example** (Stage a profile in an empty repository)
 *
 * ```ts
 * import { Effect, Option } from "effect";
 * import { SignedRepo } from "effect-atproto";
 *
 * const firstProfile = (did: string) =>
 *   Effect.gen(function* () {
 *     const repository = yield* SignedRepo.Repository;
 *     const empty = yield* repository.open({did, bytes: Option.none()});
 *     return yield* empty.stageCreate({collection: "app.bsky.actor.profile", rkey: "self", record: {
 *       $type: "app.bsky.actor.profile",
 *       displayName: "Alice",
 *     }});
 *   });
 * ```
 */
export interface Snapshot {
  /** Commit metadata of this view, or None for an empty repository. */
  readonly head: Option.Option<Head>;

  /** Read a record and optionally require its exact current CID. Return None for a missing record or a CID mismatch. */
  readonly getRecord: (options: {
    readonly collection: string;
    readonly rkey: string;
    readonly cid?: string;
  }) => Effect.Effect<Option.Option<StoredRecord>, RepositoryError>;

  /**
   * Read a collection page. Keys are descending by default and ascending
   * when `reverse` is true. A cursor is an exclusive bound.
   */
  readonly listRecords: (options: {
    readonly collection: string;
    readonly limit: number;
    readonly cursor?: string;
    readonly reverse?: boolean;
  }) => Effect.Effect<RecordPage, RepositoryError>;

  /**
   * Sign and stage a single creation at a collection and record key.
   * The write takes a map of AT Protocol data values.
   */
  readonly stageCreate: (options: {
    readonly collection: string;
    readonly rkey: string;
    readonly record: RecordInput;
  }) => Effect.Effect<
    StagedCreate,
    RepositoryError | RecordAlreadyExists | SigningError,
    Signer
  >;

  /** Stage a replacement of an existing record at the same repository path. */
  readonly stageUpdate: (options: {
    readonly collection: string;
    readonly rkey: string;
    readonly record: RecordInput;
  }) => Effect.Effect<
    StagedUpdate,
    RepositoryError | RecordNotFound | SigningError,
    Signer
  >;

  /** Stage removal of a record. An absent record returns None without a commit. */
  readonly stageDelete: (options: {
    readonly collection: string;
    readonly rkey: string;
  }) => Effect.Effect<
    Option.Option<StagedWrite>,
    RepositoryError | SigningError,
    Signer
  >;

  /**
   * Sign 1 to 200 writes in one commit. A repeated path fails with
   * {@link DuplicatePath}.
   * Creates require a new path. Updates and deletes require an existing one.
   * `results` follows request order, including unchanged updates that are
   * omitted from `diff.ops`. A failed batch leaves this snapshot untouched.
   * Staging captures the operations when it starts. Keep the record values
   * and their nested byte arrays read-only until staging finishes.
   */
  readonly stageWrites: (options: {
    readonly writes: Arr.NonEmptyReadonlyArray<RecordWrite>;
  }) => Effect.Effect<
    StagedBatch,
    | RepositoryError
    | DuplicatePath
    | RecordAlreadyExists
    | RecordNotFound
    | SigningError,
    Signer
  >;
}

/**
 * The changed blocks and event for a signed batch. Store `added` by CID,
 * update the record index from `diff.ops` and remove only unreferenced
 * candidates from `removed`. Multiple paths can share the same record CID.
 * Commit those changes, the new head and the event in one transaction
 * conditional on the original head.
 */
export interface StagedBlocks {
  readonly added: ReadonlyArray<Car.Block>;
  readonly removed: ReadonlyArray<LexCbor.CidLink>;
  readonly diff: RepoDiff;
  readonly results: Arr.NonEmptyReadonlyArray<RecordOperation>;
}

/**
 * A scoped view of one trusted head. Reads resolve blocks on demand.
 * Provide {@link Signer} when staging a batch. Reopen the next head after
 * committing the {@link StagedBlocks} to your store.
 */
export interface BlockView {
  /** The expected signed commit, or None before the first write. */
  readonly head: Option.Option<Head>;
  /** Follow a record path and check the optional record CID. */
  readonly getRecord: Snapshot["getRecord"];
  /**
   * Read every path and record CID in key order for an index integrity check.
   * Traverses the entire tree without loading record bodies.
   */
  readonly recordIndex: Effect.Effect<
    ReadonlyArray<{ readonly path: string; readonly cid: LexCbor.CidLink }>,
    RepositoryError
  >;
  /** Stage one to 200 distinct paths without exporting a full CAR. */
  readonly stageWrites: (options: {
    readonly writes: Arr.NonEmptyReadonlyArray<RecordWrite>;
  }) => Effect.Effect<
    StagedBlocks,
    | RepositoryError
    | DuplicatePath
    | RecordAlreadyExists
    | RecordNotFound
    | SigningError,
    Signer
  >;
}

/**
 * Open committed snapshots, verify incremental updates and recover
 * missing transitions. Provide `Repository.layer` once for the
 * application and keep a separate {@link Snapshot} for each account.
 */
export class Repository extends Context.Service<
  Repository,
  {
    /**
     * Open a stored CAR for an account DID, or pass `Option.none()`
     * for an empty repository. Keep the supplied bytes read-only for
     * the lifetime of the view.
     *
     * **Details**
     *
     * Omit `expectedCid` to skip the head check. Pass `Option.some(cid)`
     * to require that commit as the first CAR root, or `Option.none()`
     * to require empty state.
     *
     * **Gotchas**
     *
     * Opening a CAR checks block hashes and the account DID. Use
     * `Repository.recover` to verify a downloaded snapshot's
     * signature before relying on it.
     *
     * **Example** (Read a record only if its CID still matches)
     *
     * ```ts
     * import { Effect, Option } from "effect";
     * import { SignedRepo } from "effect-atproto";
     *
     * const profile = (did: string, bytes: Uint8Array, recordCid: string) =>
     *   Effect.gen(function* () {
     *     const repository = yield* SignedRepo.Repository;
     *     const view = yield* repository.open({did, bytes: Option.some(bytes)});
     *     return yield* view.getRecord({collection: "app.bsky.actor.profile", rkey: "self", cid: recordCid});
     *   });
     * ```
     */
    readonly open: (options: {
      readonly did: string;
      readonly bytes: Option.Option<Uint8Array>;
      readonly expectedCid?: Option.Option<Syntax.Cid>;
    }) => Effect.Effect<Snapshot, RepositoryError>;

    /**
     * Open a trusted local head with a CID lookup. Supply `Option.none()`
     * for a new repository. Keep the blocks for this head readable until
     * the scope closes. Each fetched block is checked against its CID.
     * The application authenticates the stored head and owns persistence.
     * Each operation cancels its outstanding lookups when interrupted.
     *
     * **Example** (Read one post from a trusted local block store)
     *
     * ```ts
     * import { Effect, Option } from "effect";
     * import { type LexCbor, SignedRepo } from "effect-atproto";
     *
     * const readPost = (
     *   did: string,
     *   root: LexCbor.CidLink,
     *   blocks: ReadonlyMap<string, Uint8Array>,
     *   rkey: string,
     * ) =>
     *   Effect.gen(function* () {
     *     const repository = yield* SignedRepo.Repository;
     *     const view = yield* repository.openBlocks({
     *       did,
     *       root: Option.some(root),
     *       get: (cid) => Effect.sync(() => Option.fromUndefinedOr(blocks.get(cid.toString()))),
     *     });
     *     return yield* view.getRecord({ collection: "app.bsky.feed.post", rkey });
     *   }).pipe(Effect.scoped, Effect.provide(SignedRepo.Repository.layer));
     * ```
     */
    readonly openBlocks: (options: {
      readonly did: string;
      readonly root: Option.Option<LexCbor.CidLink>;
      readonly get: (
        cid: LexCbor.CidLink,
      ) => Effect.Effect<Option.Option<Uint8Array>, RepositoryError>;
    }) => Effect.Effect<BlockView, RepositoryError, Scope.Scope>;

    /**
     * Verify a {@link RepoDiff} against a trusted signing key and the last
     * verified CAR. Return the new full snapshot. Pass `Option.none()`
     * for the first commit.
     *
     * **Details**
     *
     * Supply the account DID separately from its trusted `did:key`.
     * The verifier checks continuity, the commit signature, CID and
     * revision, and matches advertised operations by path. Commit the
     * returned CAR and the corresponding checkpoint together.
     *
     * **Gotchas**
     *
     * A {@link VerificationError} with `reason._tag === "Continuity"` means the
     * update does not follow the saved head. Keep the last verified
     * state and use `Repository.recover` to bridge a gap.
     *
     * **Example** (Advance from a verified snapshot)
     *
     * ```ts
     * import { Option } from "effect";
     * import { SignedRepo } from "effect-atproto";
     *
     * const advance = (
     *   did: string,
     *   signingKey: string,
     *   previous: Uint8Array,
     *   event: SignedRepo.RepoDiff,
     * ) =>
     *   SignedRepo.Repository.use((repository) =>
     *     repository.verify({did, signingKey, previous: Option.some(previous), event}),
     *   );
     * ```
     */
    readonly verify: (options: {
      readonly did: string;
      readonly signingKey: string;
      readonly previous: Option.Option<Uint8Array>;
      readonly event: RepoDiff;
    }) => Effect.Effect<Uint8Array, RepositoryError | VerificationError>;

    /**
     * Verify a full snapshot and derive the net record changes from
     * the last verified CAR. Pass `Option.none()` for an empty baseline.
     *
     * **Details**
     *
     * Request the full CAR with {@link Sync.getRepo} without `since`.
     * The snapshot must contain all required blocks and advance the
     * previous revision. The derived diff must fit the event limits
     * of 200 operations and 2,000,000 CAR bytes.
     *
     * **Gotchas**
     *
     * The download can race with new commits. Match the recovered
     * commit CID and revision to the upstream event before saving
     * its stream cursor.
     *
     * **Example** (Check whether a recovered head matches a stream event)
     *
     * ```ts
     * import { Effect, Option } from "effect";
     * import { SignedRepo } from "effect-atproto";
     *
     * const recoverAt = (
     *   did: string,
     *   signingKey: string,
     *   previous: Uint8Array,
     *   snapshot: Uint8Array,
     *   event: { commit: string; rev: string },
     * ) =>
     *   Effect.gen(function* () {
     *     const repository = yield* SignedRepo.Repository;
     *     const state = yield* repository.recover({
     *       did, signingKey, previous: Option.some(previous), snapshot,
     *     });
     *     const { commit, rev } = state.diff;
     *     return commit.toString() === event.commit && rev === event.rev
     *       ? Option.some(state)
     *       : Option.none();
     *   });
     * ```
     */
    readonly recover: (options: {
      readonly did: string;
      readonly signingKey: string;
      readonly previous: Option.Option<Uint8Array>;
      readonly snapshot: Uint8Array;
    }) => Effect.Effect<RecoveredSnapshot, RepositoryError | VerificationError>;
  }
>()("effect-atproto/SignedRepo/Repository") {
  private static readonly make = Effect.tryPromise({
    try: () => import("./internal/signedRepo.js"),
    catch: (cause) =>
      new BackendUnavailable({
        message:
          "Could not load the signed repository backend. Install @atproto/repo to use SignedRepo.Repository.layer.",
        cause,
      }),
  }).pipe(
    Effect.map(({ open, openBlocks, verify, recover }) =>
      Repository.of({ open, openBlocks, verify, recover }),
    ),
  );

  /**
   * Load the optional `@atproto/repo` peer for tree changes, signing and
   * verification. A missing backend fails with {@link BackendUnavailable}
   * during layer construction. Use `openBlocks` for a scoped block reader.
   */
  static readonly layer = Layer.effect(this, this.make);
}
