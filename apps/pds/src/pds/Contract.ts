/**
 * XRPC descriptors for the first PDS slice: text-post creation and repo commits.
 */
import { isCid, type Cid } from "@atproto/lex-data";
import { Xrpc, XrpcBody, XrpcGroup, RequireAccount } from "@repo/atproto";
import { Array as Arr, Schema } from "effect";

/** The public record collection served by this PDS. */
export const PostCollection = "app.bsky.feed.post";

/** The create grant issued to the pre-provisioned local account. */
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

const Timestamp = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      !Number.isNaN(Date.parse(value)) &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(
        value,
      ),
    { description: "a datetime with a timezone" },
  ),
);
const RecordKey = Schema.String.check(
  Schema.isPattern(/^[2-7a-j][2-7a-z]{12}$/),
);
const CidLink = Schema.declare((value): value is Cid => isCid(value));

/** Validates the text-only post shape accepted by this slice. */
export const TextPost = Schema.Struct({
  $type: Schema.Literal(PostCollection),
  text: Text,
  createdAt: Timestamp,
});

/** An accepted text-only post with its record type and creation time. */
export type TextPost = typeof TextPost.Type;

const PostCreated = Schema.Struct({
  uri: Schema.String,
  cid: Schema.String,
  commit: Schema.Struct({ cid: Schema.String, rev: Schema.String }),
  validationStatus: Schema.Literal("valid"),
});

/** Public result of a committed post write. */
export type PostCreated = typeof PostCreated.Type;

/** Protected createRecord operation for the pre-provisioned test accounts. */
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

/** Commit payload carried in a public subscribeRepos message. */
export const Commit = Schema.Struct({
  seq: Schema.Int.check(Schema.isGreaterThan(0)),
  repo: Schema.String,
  commit: CidLink,
  rev: Schema.String,
  since: Schema.NullOr(Schema.String),
  prevData: Schema.optionalKey(CidLink),
  ops: Schema.Array(
    Schema.Struct({
      action: Schema.Literal("create"),
      path: Schema.String,
      cid: CidLink,
    }),
  ),
  blocks: Schema.Uint8Array,
  rebase: Schema.Literal(false),
  tooBig: Schema.Literal(false),
  blobs: Schema.Array(CidLink),
  time: Timestamp,
});

/** A sequenced commit with its signed commit CID, record operation, and CAR diff. */
export type Commit = typeof Commit.Type;

/** Public repository feed. Omit the cursor to follow only new commits. */
export const subscribeRepos = Xrpc.subscription(
  "com.atproto.sync.subscribeRepos",
  {
    params: Schema.Struct({ cursor: Schema.optionalKey(Schema.Natural) }),
    message: { "#commit": Commit },
    errors: ["FutureCursor", "InternalServerError"],
  },
);

/** Shared contract for the PDS write and public subscription. */
export const PdsApi = XrpcGroup.make(
  "pds",
  createRecord,
  subscribeRepos,
).middleware(createRecord, RequireAccount);
