/**
 * Publish a plain-text post with {@link createWithSession} for a bound account
 * or {@link create} for an authenticated HTTP transport.
 *
 * ## Quickstart
 *
 * **Example** (Prepare a write using the author's PDS)
 *
 * ```ts
 * import { Post } from "@effect-atproto/bsky";
 * import type { Syntax } from "@effect-atproto/core";
 *
 * const publish = (origin: string, repo: Syntax.Did) =>
 *   Post.create({ origin, repo, text: "Hello from Effect!" });
 * ```
 */

import {
  AtUri,
  Lexicon,
  Repo,
  Syntax,
  Xrpc,
  XrpcClient,
} from "@effect-atproto/core";
import { DateTime, Effect, Schema, SchemaGetter } from "effect";
import { boundedString } from "./internal/text.js";

/**
 * Validate a plain-text post before publishing. Without an embed, text
 * must be nonempty and fit both 300 graphemes and 3,000 UTF-8 bytes.
 */
export const Text = boundedString(3000, 300)
  .check(Schema.isNonEmpty())
  .pipe(Schema.brand("~effect-atproto/bsky/Post/Text"));

/**
 * The string validated by {@link Text}.
 */
export type Text = typeof Text.Type;

const post = Lexicon.collection("app.bsky.feed.post", {
  key: "tid",
  fields: { text: Text, createdAt: Syntax.Datetime },
});

/**
 * Check a feed post with nonempty text and a timestamp. This subset
 * preserves additional fields and excludes posts with only an embed.
 */
export const PlainTextRecord = post.record;

/**
 * A feed post decoded by {@link PlainTextRecord}.
 */
export type PlainTextRecord = typeof PlainTextRecord.Type;

/**
 * Fields the caller supplies for a plain-text post. Omit `createdAt` to
 * use the Effect clock when the write runs.
 */
export interface Draft {
  readonly text: string;
  readonly createdAt?: Syntax.Datetime;
}

/**
 * The record URI, CID and PDS-assigned key of an acknowledged post,
 * together with the timestamp submitted in the record.
 */
export interface Receipt {
  readonly uri: AtUri.Record;
  readonly cid: Syntax.Cid;
  readonly rkey: Syntax.Tid;
  readonly createdAt: Syntax.Datetime;
}

const { createRecord } = Repo.endpoints(post);

// Require a DID before dispatch so the response can identify the same repository.
const input = Xrpc.json(
  createRecord.input.schema.mapFields((fields) => ({
    ...fields,
    repo: Syntax.Did,
  })),
);

const address = Schema.Struct({
  value: AtUri.Record,
  parts: AtUri.RecordPartsFromString.pipe(
    Schema.decodeTo(
      AtUri.RecordParts.mapFields((fields) => ({
        ...fields,
        rkey: Syntax.Tid,
      })),
    ),
  ),
});

const output = createRecord.output.schema.mapFields((fields) => ({
  ...fields,
  uri: fields.uri.pipe(
    Schema.decodeTo(address, {
      decode: SchemaGetter.transform((uri: string) => ({
        value: uri,
        parts: uri,
      })),
      encode: SchemaGetter.transform(({ value }: typeof address.Encoded) =>
        AtUri.Record.make(value),
      ),
    }),
  ),
}));

const preparePost = Effect.fnUntraced(function* (
  repo: Syntax.Did,
  draft: Draft,
) {
  const createdAt =
    draft.createdAt === undefined
      ? DateTime.formatIso(yield* DateTime.now)
      : draft.createdAt;

  const text = yield* Schema.decodeEffect(Text)(draft.text).pipe(
    Effect.mapError(
      (cause) =>
        new XrpcClient.RequestError({
          nsid: createRecord.nsid,
          reason: "input",
          message: "Invalid post text.",
          cause,
        }),
    ),
  );

  const record = { $type: post.nsid, text, createdAt } as const;

  const checked = output.check(
    Schema.makeFilter(({ uri }) => uri.parts.repo === repo, {
      description: "a post URI in the author's repository",
    }),
  );

  return {
    endpoint: { ...createRecord, input, output: Xrpc.json(checked) },
    body: { repo, collection: post.nsid, record },
  } as const;
});

function receipt(
  { uri, cid }: typeof output.Type,
  createdAt: Syntax.Datetime,
): Receipt {
  return {
    uri: uri.value,
    cid,
    rkey: uri.parts.rkey,
    createdAt,
  };
}

/**
 * Create one post on the author's PDS. Provide an `XrpcClient.Client`
 * authenticated for the supplied origin and account DID. Use
 * {@link createWithSession} when the session already owns the destination.
 *
 * The Effect clock supplies an ISO timestamp unless the caller provides one.
 * The PDS assigns the record key. Check the repository before retrying a
 * failed write. A lost or invalid response can follow a successful commit.
 */
export const create = Effect.fn("Post.create")(function* (
  options: Draft & {
    readonly origin: string;
    readonly repo: Syntax.Did;
  },
) {
  const { endpoint, body } = yield* preparePost(options.repo, options);

  const result = yield* XrpcClient.procedure(endpoint, {
    origin: options.origin,
    input: body,
  });

  return receipt(result, body.record.createdAt);
});

/**
 * Create one post with the account DID and the session's bound PDS.
 * The session supplies the transport. Its send failures are preserved in
 * `XrpcSessionTransportError`. Check the repository before retrying a write
 * when the response is missing or invalid.
 *
 * **Example** (Post as the signed-in account)
 *
 * ```ts
 * import { Post } from "@effect-atproto/bsky";
 * import type { XrpcClient } from "@effect-atproto/core";
 *
 * const publish = (account: XrpcClient.OAuthAccount) =>
 *   Post.createWithSession(account, { text: "Hello from Effect!" });
 * ```
 */
export const createWithSession = Effect.fn("Post.createWithSession")(function* <
  E,
>(
  account: {
    readonly did: Syntax.Did;
    readonly client: XrpcClient.SessionClient<E>;
  },
  draft: Draft,
) {
  const { endpoint, body } = yield* preparePost(account.did, draft);
  const result = yield* account.client.procedure(endpoint, { input: body });

  return receipt(result, body.record.createdAt);
});
