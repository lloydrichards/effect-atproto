/** Translate the repository peer's throwing decoder and asynchronous verifier. */
import {
  type Commit,
  def,
  parseObjByDef,
  verifyCommitSig,
} from "@atproto/repo";
import type { Car } from "@effect-atproto/core";
import { Effect } from "effect";
import { RejectedCommit } from "./Verify.js";

export const invalidSync = (cause?: unknown) =>
  new RejectedCommit({ message: "Invalid signed repository reset.", cause });

export const decodeCommit = (
  bytes: Uint8Array,
  root: Car.Archive["roots"][number],
) =>
  Effect.try({
    try: () => parseObjByDef(bytes, root, def.commit).obj,
    catch: invalidSync,
  });

export const checkSignature = (commit: Commit, key: string) =>
  Effect.tryPromise({
    try: () => verifyCommitSig(commit, key),
    catch: invalidSync,
  });
