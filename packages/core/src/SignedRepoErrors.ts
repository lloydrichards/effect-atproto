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
 * A create targeted an existing record or a batch targeted the same
 * `path` (`collection/rkey`) twice. Use one update to replace a record.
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
