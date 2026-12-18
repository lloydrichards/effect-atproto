/**
 * XRPC descriptors for text-post writes, public reads, and repository events.
 */
import { XrpcGroup, RequireAccount } from "effect-atproto";
import { createRecord, getRecord, listRecords } from "@repo/domain/Post";
import { getRepo, subscribeRepos } from "@repo/domain/RepoStream";

export {
  CreatePostScope,
  createRecord,
  getRecord,
  listRecords,
  PostCollection,
  type PostCreated,
  TextPost,
} from "@repo/domain/Post";

/** Shared contract for the protected write, public reads, and subscription. */
export const PdsApi = XrpcGroup.make(
  "pds",
  createRecord,
  getRecord,
  listRecords,
  getRepo,
  subscribeRepos,
).middleware(createRecord, RequireAccount);
