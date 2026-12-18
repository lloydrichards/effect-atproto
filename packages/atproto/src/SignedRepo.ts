/**
 * Open account repository snapshots, stage signed writes, and verify
 * incremental updates using {@link Repository}.
 */
import type { LexMap } from "@atproto/lex-data";
import { Context, Effect, Layer } from "effect";
import type * as Car from "./Car.js";
import type * as LexCbor from "./LexCbor.js";
import {
  type RecordAlreadyExists,
  RepositoryError,
} from "./SignedRepoErrors.js";

export { RecordAlreadyExists, RepositoryError } from "./SignedRepoErrors.js";

/**
 * A committed repository head. `data` identifies the root of its signed MST.
 */
export interface Head {
  readonly cid: LexCbor.CidLink;
  readonly rev: string;
  readonly data: LexCbor.CidLink;
}

/**
 * A repository key provider. Sign receives the canonical unsigned commit
 * bytes and performs the AT Protocol signature operation.
 */
export interface SigningKey {
  readonly did: () => string;
  readonly jwtAlg: string;
  readonly sign: (bytes: Uint8Array) => Promise<Uint8Array>;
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
 * The signed state and advertised writes of a create-only repository event.
 * `blocks` is the incremental CAR rooted at `commit`.
 */
export interface CreateDiff {
  readonly repo: string;
  readonly commit: LexCbor.CidLink;
  readonly rev: string;
  readonly since: string | null;
  readonly prevData?: LexCbor.CidLink;
  readonly ops: ReadonlyArray<{
    readonly action: "create";
    readonly path: string;
    readonly cid: LexCbor.CidLink;
  }>;
  readonly blocks: Uint8Array;
}

/**
 * The result of staging one record creation. Persist the full snapshot and
 * its corresponding diff together before publishing the update.
 */
export interface StagedCreate {
  readonly snapshot: Uint8Array;
  readonly diff: CreateDiff;
  readonly recordCid: LexCbor.CidLink;
}

/**
 * A complete verified snapshot and its derived create-only transition from
 * the caller's last verified state.
 */
export interface RecoveredSnapshot {
  readonly snapshot: Uint8Array;
  readonly diff: CreateDiff;
}

/**
 * An account's immutable repository view, backed by a hash-checked CAR snapshot.
 * The empty repository has no head. Stage and verify operations produce
 * separate snapshots that the caller may commit to durable storage.
 */
export interface Snapshot {
  /** Commit metadata of this view, or null for an empty repository. */
  readonly head: Head | null;

  /** Read a record and optionally require its exact current CID. */
  readonly getRecord: (
    collection: string,
    rkey: string,
    cid?: string,
  ) => Effect.Effect<StoredRecord | null, RepositoryError>;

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
}

/**
 * Opens signed-repository views for PDS writers or Relay consumers.
 */
export class Repository extends Context.Service<
  Repository,
  {
    /**
     * Open the account's committed CAR, or pass null for empty state. The
     * supplied bytes must stay read-only for the lifetime of the view. Provide
     * the persisted head CID to check it against the CAR root, or null to
     * require an empty snapshot.
     */
    readonly open: (
      did: string,
      bytes: Uint8Array | null,
      expectedCid?: string | null,
    ) => Effect.Effect<Snapshot, RepositoryError>;

    /**
     * Verify a create-only diff against a committed snapshot and trusted
     * signing key. Return the new snapshot after validating the signature,
     * continuity, and advertised record operations.
     */
    readonly verify: (
      did: string,
      signingKey: string,
      snapshot: Uint8Array | null,
      event: CreateDiff,
    ) => Effect.Effect<Uint8Array, RepositoryError>;

    /**
     * Verify a full snapshot and derive a create-only diff against the last
     * verified CAR, or null for an empty baseline. Callers must match the
     * snapshot's commit CID and revision to an upstream event before using
     * its stream cursor.
     */
    readonly recover: (
      did: string,
      signingKey: string,
      previous: Uint8Array | null,
      snapshot: Uint8Array,
    ) => Effect.Effect<RecoveredSnapshot, RepositoryError>;
  }
>()("effect-atproto/SignedRepo/Repository") {
  /**
   * Load the reference repository backend for MST changes, signing and proof
   * verification. Each view uses an in-memory blockstore and Effect CAR framing.
   */
  static readonly layer = Layer.effect(
    Repository,
    Effect.tryPromise({
      try: () => import("./internal/signedRepo.js"),
      catch: (cause) =>
        new RepositoryError({
          operation: "open",
          message: "Could not load the signed repository backend.",
          cause,
        }),
    }).pipe(
      Effect.map(({ open, verify, recover }) =>
        Repository.of({ open, verify, recover }),
      ),
    ),
  );
}
