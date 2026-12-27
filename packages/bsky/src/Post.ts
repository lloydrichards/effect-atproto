/**
 * Publish a plain-text post with {@link create} and an authenticated XRPC client.
 *
 * ## Quickstart
 *
 * **Example** (Prepare a write using the author's PDS)
 *
 * ```ts
 * import { Post } from "@effect-atproto/bsky";
 * import type { Syntax, XrpcClient } from "@effect-atproto/core";
 *
 * const publish = (client: XrpcClient.Client, origin: string, repo: Syntax.Did) =>
 *   Post.create(client, { origin, repo, text: "Hello from Effect!" });
 * ```
 */

import {
  Lexicon,
  Repo,
  Syntax,
  Xrpc,
  type XrpcClient,
} from "@effect-atproto/core";
import { DateTime, Effect, Schema, String as Str } from "effect";
import { boundedString } from "./internal/text.js";

/**
 * Validate a plain-text post before publishing. Without an embed, text
 * must be nonempty and fit both 300 graphemes and 3,000 UTF-8 bytes.
 */
export const Text = boundedString(3000, 300).check(Schema.isNonEmpty());

/**
 * The string validated by {@link Text}.
 */
export type Text = typeof Text.Type;

const post = Lexicon.collection("app.bsky.feed.post", {
  key: "tid",
  fields: { text: Text, createdAt: Syntax.Datetime },
});

const { createRecord } = Repo.endpoints(post);

// Require a DID before dispatch so the response can identify the same repository.
const input = Xrpc.json(
  createRecord.input.schema.mapFields((fields) => ({
    ...fields,
    repo: Syntax.Did,
  })),
);

/**
 * Create one post on the author's PDS. Supply a client authenticated for
 * that origin and the account DID. The Effect clock supplies an ISO timestamp
 * unless the caller provides one. The PDS assigns the record key.
 *
 * Check the repository before retrying a failed write. A lost or invalid
 * response can follow a successful commit.
 */
export const create = Effect.fn("Post.create")(function* (
  client: Pick<XrpcClient.Client, "procedure">,
  options: {
    readonly origin: string;
    readonly repo: Syntax.Did;
    readonly text: string;
    readonly createdAt?: Syntax.Datetime;
  },
) {
  const { origin, repo, text } = options;

  const createdAt =
    options.createdAt === undefined
      ? DateTime.formatIso(yield* DateTime.now)
      : options.createdAt;

  const output = createRecord.output.schema.check(
    Schema.makeFilter(({ uri }) => Str.startsWith(uri, `at://${repo}/`), {
      description: "a post URI in the author's repository",
    }),
  );

  const { uri, cid } = yield* client.procedure(
    { ...createRecord, input, output: Xrpc.json(output) },
    {
      origin,
      input: {
        repo,
        collection: post.nsid,
        record: { $type: post.nsid, text, createdAt },
      },
    },
  );

  return { uri, cid };
});
