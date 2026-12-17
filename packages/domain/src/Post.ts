/**
 * Defines the demo's text-only post and shared {@link createRecord} descriptor.
 */
import { Xrpc, XrpcBody } from "@repo/atproto";
import { Array as Arr, Schema } from "effect";
import { RepoTimestamp } from "./RepoStream.js";

/**
 * The Bluesky post collection stored in each account's repository.
 */
export const PostCollection = "app.bsky.feed.post";

/**
 * The OAuth permission to create records in {@link PostCollection}.
 */
export const CreatePostScope = "repo:app.bsky.feed.post?action=create";

const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const Text = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      encoder.encode(value).length <= 3000 &&
      Arr.fromIterable(graphemes.segment(value)).length <= 300,
    { description: "text of at most 300 graphemes and 3000 UTF-8 bytes" },
  ),
);

/**
 * Validates a post with a timezone-bearing creation time and text up to
 * 300 graphemes and 3000 UTF-8 bytes.
 */
export const TextPost = Schema.Struct({
  $type: Schema.Literal(PostCollection),
  text: Text,
  createdAt: RepoTimestamp,
});

/**
 * A decoded {@link TextPost} from a repository record.
 */
export type TextPost = typeof TextPost.Type;

const RecordKey = Schema.String.check(
  Schema.isPattern(/^[2-7a-j][2-7a-z]{12}$/),
);

const PostCreated = Schema.Struct({
  uri: Schema.String,
  cid: Schema.String,
  commit: Schema.Struct({ cid: Schema.String, rev: Schema.String }),
  validationStatus: Schema.Literal("valid"),
});

/**
 * A committed post with its AT URI, record CID, and repository commit.
 */
export type PostCreated = typeof PostCreated.Type;

/**
 * Create a text post on the selected test account's PDS. Supply the account
 * DID as `repo`. Use DPoP with {@link CreatePostScope} for browser OAuth, or
 * the disposable bearer token configured on a PDS in direct test mode.
 * The demo PDS requires validation and rejects `validate: false`.
 */
export const createRecord = Xrpc.procedure("com.atproto.repo.createRecord", {
  input: XrpcBody.json(
    Schema.Struct({
      repo: Schema.String,
      collection: Schema.String,
      record: Schema.Unknown,
      rkey: Schema.optionalKey(RecordKey),
      swapCommit: Schema.optionalKey(Schema.String),
      validate: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  output: XrpcBody.json(PostCreated),
  errors: [
    "Forbidden",
    "InvalidRequest",
    "InvalidSwap",
    "RecordAlreadyExists",
    "RepoBusy",
    "InternalServerError",
  ],
});
