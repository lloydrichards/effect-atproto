/**
 * XRPC descriptors for the first PDS slice: text-post creation and repo commits.
 */
import { XrpcGroup, RequireAccount } from "@repo/atproto";
import { createRecord } from "@repo/domain/Post";
import { subscribeRepos } from "@repo/domain/RepoStream";

export {
  CreatePostScope,
  createRecord,
  PostCollection,
  type PostCreated,
  TextPost,
} from "@repo/domain/Post";

/** Shared contract for the PDS write and public subscription. */
export const PdsApi = XrpcGroup.make(
  "pds",
  createRecord,
  subscribeRepos,
).middleware(createRecord, RequireAccount);
