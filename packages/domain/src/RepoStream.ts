/**
 * The shared repo-event contract used by the public PDS and Relay streams.
 */
import { isCid, type Cid } from "@atproto/lex-data";
import { Xrpc } from "@repo/atproto";
import { Schema } from "effect";

/** Validates the timezone-bearing datetime used in repo records and events. */
export const RepoTimestamp = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      !Number.isNaN(Date.parse(value)) &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(
        value,
      ),
    { description: "a datetime with a timezone" },
  ),
);

const CidLink = Schema.declare((value): value is Cid => isCid(value));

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
  time: RepoTimestamp,
});

/** A sequenced commit with its signed commit CID, record operation, and CAR diff. */
export type Commit = typeof Commit.Type;

/** Public repository feed. Omit the cursor to follow only new commits. */
export const subscribeRepos = Xrpc.subscription(
  "com.atproto.sync.subscribeRepos",
  {
    params: Schema.Struct({ cursor: Schema.optionalKey(Schema.Natural) }),
    message: {
      "#commit": Commit,
      "#info": Schema.Struct({
        name: Schema.String,
        message: Schema.optionalKey(Schema.String),
      }),
    },
    errors: ["FutureCursor", "ConsumerTooSlow", "InternalServerError"],
  },
);
