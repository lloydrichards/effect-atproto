/**
 * Open account repository snapshots, stage signed writes, and verify
 * incremental updates using {@link Repository}.
 */
import { Context, Effect, Layer, type Option, type Schema } from "effect";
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

type LexValue =
  | Exclude<Schema.Json, Schema.JsonArray | Schema.JsonObject>
  | Uint8Array
  | LexCbor.CidLink
  | Array<LexValue>
  | LexMap;

type LexMap = { [key in string]?: LexValue };

export {
  RecordAlreadyExists,
  RecordNotFound,
  RepositoryError,
} from "./SignedRepoErrors.js";

/**
 * A committed repository head. `data` identifies the root of its signed MST.
 */
export interface Head {
  readonly cid: LexCbor.CidLink;
  readonly rev: string;
  readonly data: LexCbor.CidLink;
}

/**
 * Read-only CBOR bytes and the content identifier of a record at a repo path.
 */
export interface StoredRecord extends Car.Block {
  readonly path: string;
}

/**
 * A page ordered by record key. Pass its cursor back with the same collection
 * and direction to continue. The last page omits the cursor.
 */
export interface RecordPage {
  readonly records: ReadonlyArray<StoredRecord>;
  readonly cursor?: string;
}

/**
 * A record operation in a signed repository diff. Updates and deletes can
 * include the previous record CID. Deletes carry a null current CID.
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
 * The signed state and advertised operations of a repository event.
 * `blocks` is the incremental CAR rooted at `commit`.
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
 * A repository diff whose operations are all record creations.
 */
export interface CreateDiff extends RepoDiff {
  readonly ops: ReadonlyArray<
    Extract<RecordOperation, { readonly action: "create" }>
  >;
}

/**
 * The result of staging one record creation. Persist the full snapshot and
 * its corresponding diff together before publishing the update.
 */
export interface StagedCreate extends StagedWrite {
  readonly diff: CreateDiff;
  readonly recordCid: LexCbor.CidLink;
}

/**
 * A signed change that can be persisted with its full snapshot.
 */
export interface StagedWrite {
  readonly snapshot: Uint8Array;
  readonly diff: RepoDiff;
}

/**
 * A replacement of an existing record, including its new content CID.
 * An identical replacement yields a commit with an empty operation list.
 */
export interface StagedUpdate extends StagedWrite {
  readonly recordCid: LexCbor.CidLink;
}

/**
 * A complete verified snapshot and its derived transition from
 * the caller's last verified state.
 */
export interface RecoveredSnapshot extends StagedWrite {}

/**
 * An account's immutable repository view, backed by a hash-checked CAR snapshot.
 * The empty repository has no head. Stage and verify operations produce
 * separate snapshots that the caller may commit to durable storage.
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
    record: LexMap,
  ) => Effect.Effect<StagedCreate, RepositoryError | RecordAlreadyExists>;

  /** Stage a replacement of an existing record at the same repository path. */
  readonly stageUpdate: (
    key: SigningKey,
    collection: string,
    rkey: string,
    record: LexMap,
  ) => Effect.Effect<StagedUpdate, RepositoryError | RecordNotFound>;

  /** Stage removal of a record. An absent record returns None without a commit. */
  readonly stageDelete: (
    key: SigningKey,
    collection: string,
    rkey: string,
  ) => Effect.Effect<Option.Option<StagedWrite>, RepositoryError>;
}

/**
 * Opens signed-repository views for PDS writers or Relay consumers.
 */
export class Repository extends Context.Service<
  Repository,
  {
    /**
     * Open the account's committed CAR, or pass `Option.none()` for empty state. The
     * supplied bytes must stay read-only for the lifetime of the view. Provide
     * the persisted head CID in `Option.some(cid)` to check the CAR root.
     * Pass `Option.none()` to require empty state. Omit the argument to skip the check.
     */
    readonly open: (
      did: string,
      bytes: Option.Option<Uint8Array>,
      expectedCid?: Option.Option<string>,
    ) => Effect.Effect<Snapshot, RepositoryError>;

    /**
     * Verify a diff against a committed snapshot and trusted
     * signing key. Return the new snapshot after validating the signature,
     * continuity, and advertised record operations. Pass None for the first commit.
     */
    readonly verify: (
      did: string,
      signingKey: string,
      snapshot: Option.Option<Uint8Array>,
      event: RepoDiff,
    ) => Effect.Effect<Uint8Array, RepositoryError>;

    /**
     * Verify a full snapshot and derive a diff against the last
     * verified CAR, or None for an empty baseline. Callers must match the
     * snapshot's commit CID and revision to an upstream event before using
     * its stream cursor.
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
   * Load the optional `@atproto/repo` peer for MST changes, signing and proof
   * verification. Install the peer before providing this layer. Each view uses
   * an in-memory blockstore and Effect CAR framing.
   */
  static readonly layer = Layer.effect(this, this.make);
}
