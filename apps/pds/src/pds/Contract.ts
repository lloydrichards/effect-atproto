/**
 * XRPC descriptors for text-post writes, public reads, and repository events.
 */
import { Lexicon, Repo, Sync, Syntax, XrpcServer } from "@effect-atproto/core";
import { Schema } from "effect";
import {
  PostCollection,
  TextPost,
  createRecord,
  deleteRecord,
  getRecord,
  listRecords,
  putRecord,
} from "@repo/domain/Post";
import { getRepo, subscribeRepos } from "@repo/domain/RepoStream";

export {
  CreatePostScope,
  createRecord,
  deleteRecord,
  getRecord,
  listRecords,
  PostCollection,
  PostWriteScope,
  putRecord,
  type PostCreated,
  TextPost,
} from "@repo/domain/Post";

/** Use the standard batch descriptor with the local post write errors. */
export const applyWrites = {
  ...Repo.applyWrites,
  errors: putRecord.errors,
};

const collection = Schema.Literal(PostCollection);

/** Local constraints applied after checking the account and collection. */
export const PostBatch = applyWrites.input.schema.mapFields((fields) => ({
  ...fields,
  validate: Schema.optionalKey(Schema.Literal(true)),
  writes: Schema.Array(
    Schema.Union([
      Lexicon.typedObject("com.atproto.repo.applyWrites#create", {
        collection,
        rkey: Schema.optionalKey(Syntax.Tid),
        value: TextPost,
      }),
      Lexicon.typedObject("com.atproto.repo.applyWrites#update", {
        collection,
        rkey: Syntax.RecordKey,
        value: TextPost,
      }),
      Lexicon.typedObject("com.atproto.repo.applyWrites#delete", {
        collection,
        rkey: Syntax.RecordKey,
      }),
    ]),
  ).check(Schema.isBetweenLength(1, 200)),
}));

/** Shared contract for protected writes, public reads, and subscriptions. */
export const PdsApi = XrpcServer.group(
  "pds",
  applyWrites,
  createRecord,
  putRecord,
  deleteRecord,
  getRecord,
  listRecords,
  Sync.getRepoStatus,
  getRepo,
  subscribeRepos,
)
  .requireAccount(applyWrites)
  .requireAccount(createRecord)
  .requireAccount(putRecord)
  .requireAccount(deleteRecord);
