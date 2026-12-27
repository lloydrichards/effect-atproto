/**
 * Typed failures for signed repository reads, writes, and verification.
 */
import { Data } from "effect";

/**
 * The optional backend could not be loaded when building
 * {@link SignedRepo.Repository.layer}. Check the installed version of
 * `@atproto/repo` and inspect `cause` for the module loader failure.
 */
export class BackendUnavailable extends Data.TaggedError(
  "SignedBackendUnavailable",
)<{
  readonly message: string;
  readonly cause: unknown;
}> {}

/**
 * A signed repository operation failed. The `operation` field identifies
 * the failing step (`open`, `read`, `stage` or `verify`). The optional
 * `cause` holds the underlying failure. Use {@link VerificationError}
 * for a classified rejection of an incoming update.
 */
export class RepositoryError extends Data.TaggedError("SignedRepositoryError")<{
  readonly operation: "open" | "read" | "stage" | "verify";
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * An incoming repository update failed a verification check. Inspect
 * `reason._tag` or use `Effect.catchReason` with `SignedVerificationError`.
 *
 * **Details**
 *
 * For `Continuity`, keep the last verified state and request a full
 * snapshot for {@link SignedRepo.Repository.recover}. A `SignatureMismatch`
 * means the commit names the expected DID but the supplied key failed to
 * verify it. Confirm a key change separately before retrying. Reject
 * `InvalidData` without advancing the saved head.
 */
export class VerificationError extends Data.TaggedError(
  "SignedVerificationError",
)<{
  readonly reason: Data.TaggedEnum<{
    Continuity: object;
    SignatureMismatch: object;
    InvalidData: object;
  }>;
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * A batch targeted the same `path` (`collection/rkey`) twice.
 * Combine the changes into a single write for this path.
 */
export class DuplicatePath extends Data.TaggedError("SignedDuplicatePath")<{
  readonly path: string;
}> {}

/**
 * A create targeted an existing record at `path` (`collection/rkey`).
 * Use an update to replace the record.
 */
export class RecordAlreadyExists extends Data.TaggedError(
  "SignedRecordAlreadyExists",
)<{
  readonly path: string;
}> {}

/**
 * An update or batch deletion found no record at `path` (`collection/rkey`).
 * A standalone `stageDelete` returns `Option.none()` for a missing record.
 */
export class RecordNotFound extends Data.TaggedError("SignedRecordNotFound")<{
  readonly path: string;
}> {}
