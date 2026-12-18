/**
 * Specializes generated AT Protocol repository endpoints with caller-supplied
 * record codecs. The endpoint envelopes come from the bundled Lexicons.
 */
import { Schema, String as Text } from "effect";
import { endpoints } from "./RepoLexicons.js";
import { AtUri, Nsid } from "./Syntax.js";
import * as XrpcBody from "./XrpcBody.js";

const get = endpoints["com.atproto.repo.getRecord"];
const list = endpoints["com.atproto.repo.listRecords"];
const create = endpoints["com.atproto.repo.createRecord"];

const recordUri = AtUri.check(
  Schema.makeFilter((uri) => Text.split(uri, "/").length === 5, {
    description: "an AT URI addressing a repository record",
  }),
);

const isNsid = Schema.is(Nsid);

const writeRecord = create.input.schema.fields.record.check(
  Schema.makeFilter((value) => isNsid(value["$type"]), {
    description: "an AT Protocol record with a collection NSID as $type",
  }),
);

/**
 * Describe a public read of one record from its PDS. Supply its Lexicon's
 * schema to decode `value`. Omit `cid` to read the latest version.
 *
 * **Example** (Read a profile record)
 *
 * ```ts
 * import { Repo } from "effect-atproto";
 * import { Schema } from "effect";
 *
 * const profile = Repo.getRecord(Schema.Struct({
 *   $type: Schema.Literal("app.bsky.actor.profile"),
 *   displayName: Schema.optionalKey(Schema.String),
 * }));
 * // Pass profile to xrpc.query with the account's PDS origin and
 * // params { repo: "bsky.app", collection: "app.bsky.actor.profile", rkey: "self" }.
 * ```
 */
export const getRecord = <S extends Schema.Top>(record: S) => ({
  ...get,
  output: XrpcBody.json(
    get.output.schema.mapFields((fields) => ({
      ...fields,
      uri: recordUri,
      value: fields.value.pipe(Schema.decodeTo(record)),
    })),
  ),
});

/**
 * Describe a public, paginated collection read. Reuse a returned `cursor`
 * with the same repo, collection, and ordering to fetch the next page.
 * The request sends a page size of 50 when `limit` is omitted.
 */
export const listRecords = <S extends Schema.Top>(record: S) => ({
  ...list,
  output: XrpcBody.json(
    list.output.schema.mapFields((fields) => ({
      ...fields,
      records: Schema.Array(
        fields.records.value.mapFields((entry) => ({
          ...entry,
          uri: recordUri,
          value: entry.value.pipe(Schema.decodeTo(record)),
        })),
      ),
    })),
  ),
});

/**
 * Describe an authenticated write to an account's PDS. Supply a schema that
 * encodes a JSON object with `$type`. For binary fields or CID links, the
 * schema encodes the JSON `$bytes` or `$link` object. The caller supplies
 * authorization for the account and collection. `swapCommit` sets a commit
 * precondition.
 */
export const createRecord = <S extends Schema.Top>(record: S) => ({
  ...create,
  input: XrpcBody.json(
    create.input.schema.mapFields((fields) => ({
      ...fields,
      record: writeRecord.pipe(Schema.decodeTo(record)),
    })),
  ),
  output: XrpcBody.json(
    create.output.schema.mapFields((fields) => ({ ...fields, uri: recordUri })),
  ),
});
