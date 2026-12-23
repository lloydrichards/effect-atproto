/**
 * Typed failures for signed repository reads, writes, and verification.
 */
import { Data } from "effect";

/**
 * A signed repository operation failed. The `operation` field identifies
 * the failing step (`open`, `read`, `stage` or `verify`). The optional
 * `cause` holds the underlying failure.
 *
 * **Details**
 *
 * During verification, `reason: "continuity"` means the event does not
 * extend the saved head. Keep the last verified state and use
 * {@link SignedRepo.Repository.recover} with a full snapshot to catch up.
 */
export class RepositoryError extends Data.TaggedError("SignedRepositoryError")<{
  readonly operation: "open" | "read" | "stage" | "verify";
  readonly reason?: "continuity";
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * `stageCreate` found an existing record at `path` (`collection/rkey`).
 * Choose another key or use `stageUpdate` to replace that record.
 */
export class RecordAlreadyExists extends Data.TaggedError(
  "SignedRecordAlreadyExists",
)<{
  readonly path: string;
}> {}

/**
 * `stageUpdate` found no record at `path` (`collection/rkey`). Use
 * `stageCreate` to add a new record. Deleting a missing record instead
 * returns `Option.none()`.
 */
export class RecordNotFound extends Data.TaggedError("SignedRecordNotFound")<{
  readonly path: string;
}> {}
