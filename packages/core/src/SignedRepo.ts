/**
 * Read account repository snapshots, stage signed writes on a PDS and
 * verify repository events on a Relay. {@link Repository} works with
 * buffered CAR archives. Your application owns durable storage.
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
 * import { SignedRepo } from "@effect-atproto/core";
 *
 * const posts = (did: string, bytes: Uint8Array, head: string) =>
 *   Effect.gen(function* () {
 *     const repository = yield* SignedRepo.Repository;
 *     const view = yield* repository.open(
 *       did,
 *       Option.some(bytes),
 *       Option.some(head),
 *     );
 *     return yield* view.listRecords("app.bsky.feed.post", 10);
 *   }).pipe(Effect.provide(SignedRepo.Repository.layer));
 * ```
 */

import {
  Context,
  Effect,
  Layer,
  type Option,
  Schema,
  SchemaIssue,
} from "effect";
import { isMap, prepareRecordValue } from "./internal/cbor.js";
import type { SigningKey } from "./SigningKey.js";
import type { subscribeRepos } from "./Sync.js";
import type * as Car from "./Car.js";
import type * as LexCbor from "./LexCbor.js";
import {
  type RecordAlreadyExists,
  type RecordNotFound,
  RepositoryError,
} from "./SignedRepoErrors.js";

export type { SigningKey } from "./SigningKey.js";

/**
 * A native field of a {@link RecordInput}, including nested maps and arrays.
 * Missing fields read as `undefined`. Use `null` for an explicit null value.
 */
export type RecordValue =
  | Exclude<Schema.Json, Schema.JsonArray | Schema.JsonObject>
  | bigint
  | Uint8Array
  | LexCbor.CidLink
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
 * import { Lexicon, SignedRepo } from "@effect-atproto/core";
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
  RecordAlreadyExists,
  RecordNotFound,
  RepositoryError,
} from "./SignedRepoErrors.js";

/**
 * The commit at the root of a {@link Snapshot}. Use `cid` to pin the
 * commit when reopening the CAR. The `data` CID points to the root of
 * the Merkle search tree (MST) at revision `rev`.
 */
export interface Head {
  readonly cid: LexCbor.CidLink;
  readonly rev: string;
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
 * import { LexCbor, type SignedRepo } from "@effect-atproto/core";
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
 * import type { SignedRepo } from "@effect-atproto/core";
 *
 * const collection = "dev.lloydrichards.statusphere.status";
 * const writes: SignedRepo.RecordWrite[] = [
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
 * import type { SignedRepo } from "@effect-atproto/core";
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
  readonly rev: string;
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
 * import { SignedRepo } from "@effect-atproto/core";
 *
 * const firstProfile = (did: string, key: SignedRepo.SigningKey) =>
 *   Effect.gen(function* () {
 *     const repository = yield* SignedRepo.Repository;
 *     const empty = yield* repository.open(did, Option.none());
 *     return yield* empty.stageCreate(key, "app.bsky.actor.profile", "self", {
 *       $type: "app.bsky.actor.profile",
 *       displayName: "Alice",
 *     });
 *   });
 * ```
 */
export interface Snapshot {
  /** Commit metadata of this view, or None for an empty repository. */
  readonly head: Option.Option<Head>;

  /** Read a record and optionally require its exact current CID. Return None for a missing record or a CID mismatch. */
  readonly getRecord: (
    collection: string,
    rkey: string,
    cid?: string,
  ) => Effect.Effect<Option.Option<StoredRecord>, RepositoryError>;

  /**
   * Read a collection page. Keys are descending by default and ascending
   * when `reverse` is true. A cursor is an exclusive bound.
   */
  readonly listRecords: (
    collection: string,
    limit: number,
    cursor?: string,
    reverse?: boolean,
  ) => Effect.Effect<RecordPage, RepositoryError>;

  /**
   * Sign and stage a single creation at a collection and record key.
   * The write takes a map of AT Protocol data values.
   */
  readonly stageCreate: (
    key: SigningKey,
    collection: string,
    rkey: string,
    record: RecordInput,
  ) => Effect.Effect<StagedCreate, RepositoryError | RecordAlreadyExists>;

  /** Stage a replacement of an existing record at the same repository path. */
  readonly stageUpdate: (
    key: SigningKey,
    collection: string,
    rkey: string,
    record: RecordInput,
  ) => Effect.Effect<StagedUpdate, RepositoryError | RecordNotFound>;

  /** Stage removal of a record. An absent record returns None without a commit. */
  readonly stageDelete: (
    key: SigningKey,
    collection: string,
    rkey: string,
  ) => Effect.Effect<Option.Option<StagedWrite>, RepositoryError>;

  /**
   * Sign 1 to 200 writes in one commit. Each path must be unique.
   * Creates require a new path. Updates and deletes require an existing one.
   * `results` follows request order, including unchanged updates that are
   * omitted from `diff.ops`. A failed batch leaves this snapshot untouched.
   */
  readonly stageWrites: (
    key: SigningKey,
    writes: ReadonlyArray<RecordWrite>,
  ) => Effect.Effect<
    StagedWrite & { readonly results: ReadonlyArray<RecordOperation> },
    RepositoryError | RecordAlreadyExists | RecordNotFound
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
     * import { SignedRepo } from "@effect-atproto/core";
     *
     * const profile = (did: string, bytes: Uint8Array, recordCid: string) =>
     *   Effect.gen(function* () {
     *     const repository = yield* SignedRepo.Repository;
     *     const view = yield* repository.open(did, Option.some(bytes));
     *     return yield* view.getRecord("app.bsky.actor.profile", "self", recordCid);
     *   });
     * ```
     */
    readonly open: (
      did: string,
      bytes: Option.Option<Uint8Array>,
      expectedCid?: Option.Option<string>,
    ) => Effect.Effect<Snapshot, RepositoryError>;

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
     * A {@link RepositoryError} with `reason: "continuity"` means the
     * update does not follow the saved head. Keep the last verified
     * state and use `Repository.recover` to bridge a gap.
     *
     * **Example** (Advance from a verified snapshot)
     *
     * ```ts
     * import { Option } from "effect";
     * import { SignedRepo } from "@effect-atproto/core";
     *
     * const advance = (
     *   did: string,
     *   signingKey: string,
     *   previous: Uint8Array,
     *   event: SignedRepo.RepoDiff,
     * ) =>
     *   SignedRepo.Repository.use((repository) =>
     *     repository.verify(did, signingKey, Option.some(previous), event),
     *   );
     * ```
     */
    readonly verify: (
      did: string,
      signingKey: string,
      snapshot: Option.Option<Uint8Array>,
      event: RepoDiff,
    ) => Effect.Effect<Uint8Array, RepositoryError>;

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
     * import { SignedRepo } from "@effect-atproto/core";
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
     *     const state = yield* repository.recover(
     *       did, signingKey, Option.some(previous), snapshot,
     *     );
     *     const { commit, rev } = state.diff;
     *     return commit.toString() === event.commit && rev === event.rev
     *       ? Option.some(state)
     *       : Option.none();
     *   });
     * ```
     */
    readonly recover: (
      did: string,
      signingKey: string,
      previous: Option.Option<Uint8Array>,
      snapshot: Uint8Array,
    ) => Effect.Effect<RecoveredSnapshot, RepositoryError>;
  }
>()("effect-atproto/SignedRepo/Repository") {
  private static readonly make = Effect.tryPromise({
    try: () => import("./internal/signedRepo.js"),
    catch: (cause) =>
      new RepositoryError({
        operation: "open",
        message:
          "Could not load the signed repository backend. Install @atproto/repo to use SignedRepo.Repository.layer.",
        cause,
      }),
  }).pipe(
    Effect.map(({ open, verify, recover }) =>
      Repository.of({ open, verify, recover }),
    ),
  );

  /**
   * Load the optional `@atproto/repo` peer for tree changes, signing and
   * verification. A missing backend fails with {@link RepositoryError}
   * during layer construction. Each view uses an in-memory blockstore.
   */
  static readonly layer = Layer.effect(this, this.make);
}
