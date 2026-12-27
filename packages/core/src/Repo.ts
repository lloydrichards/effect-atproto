/**
 * Read and write records on an account's personal data server (PDS).
 * {@link getRecord} and {@link listRecords} decode records with a schema
 * you supply. {@link streamRecords} follows pages automatically.
 *
 * Use {@link endpoints} to check the collection name and record key on
 * each request. Writes require an authenticated client for the account,
 * such as one created by {@link XrpcClient.fromSession}.
 *
 * Supply one record schema that requires a value on both sides. Use
 * `Schema.Union` for alternatives. Optional or defaulted record fields
 * belong inside that schema.
 *
 * ## Quickstart
 *
 * **Example** (List the collections stored on a PDS)
 *
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { Repo, XrpcClient, type Syntax } from "@effect-atproto/core";
 *
 * const layer = XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer));
 *
 * const collections = (origin: string, repo: Syntax.AtIdentifier) =>
 *   Effect.gen(function* () {
 *     const info = yield* XrpcClient.query(Repo.describeRepo, {
 *       origin,
 *       params: { repo },
 *     });
 *     return info.collections;
 *   }).pipe(Effect.provide(layer));
 * ```
 */

import {
  Data,
  Effect,
  Option,
  Schema,
  SchemaGetter,
  Stream,
  type Types,
} from "effect";
import * as XrpcClient from "./XrpcClient.js";
import { endpoints as registry } from "./internal/RepoLexicons.js";
import { Record as recordUri, RecordPartsFromString } from "./AtUri.js";
import { Nsid } from "./Syntax.js";
import { type CollectionDefinition, isCollection } from "./Lexicon.js";
import { invalidDefinition, requireField } from "./internal/definition.js";
import * as Xrpc from "./Xrpc.js";

/**
 * Query a PDS by handle or DID for the account's DID document and the
 * collection NSIDs in its repository. The `handleIsCorrect` flag reports
 * the PDS's own handle check. {@link Identity.Resolver} can verify the
 * binding independently.
 */
export const describeRepo = registry["com.atproto.repo.describeRepo"];

const get = registry["com.atproto.repo.getRecord"];
const list = registry["com.atproto.repo.listRecords"];
const create = registry["com.atproto.repo.createRecord"];
const put = registry["com.atproto.repo.putRecord"];

const parseRecordUri = Schema.decodeOption(RecordPartsFromString);

const isNsid = Schema.is(Nsid);

const { record: recordSchema } = create.input.schema.fields;

const writeRecord = recordSchema.check(
  Schema.makeFilter((value) => isNsid(value["$type"]), {
    description: "an AT Protocol record with a collection NSID as $type",
  }),
);

/**
 * Build a query for one record. The PDS looks up the repository,
 * collection, and record key. Omit `cid` to read the latest version or
 * supply a CID to request that version.
 *
 * The response contains the record URI, an optional CID, and the
 * decoded `value`. The endpoint declares `RecordNotFound`.
 *
 * **Example** (Read the display name from a profile)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Repo, XrpcClient, type Syntax } from "@effect-atproto/core";
 *
 * const collection = "app.bsky.actor.profile";
 * const profile = Repo.getRecord(Schema.Struct({
 *   $type: Schema.Literal(collection),
 *   displayName: Schema.optionalKey(Schema.String),
 * }));
 *
 * const displayName = (origin: string, repo: Syntax.AtIdentifier) =>
 *   Effect.gen(function* () {
 *     const result = yield* XrpcClient.query(profile, {
 *       origin,
 *       params: { repo, collection, rkey: "self" },
 *     });
 *     return result.value.displayName;
 *   });
 * ```
 */
export function getRecord<S extends CollectionDefinition["record"]>(
  record: S & (Types.IsUnion<S> extends true ? never : unknown),
) {
  requireField(record, "record");

  return {
    ...get,
    output: Xrpc.json(
      get.output.schema.mapFields((fields) => ({
        ...fields,
        uri: recordUri,
        value: fields.value.pipe(Schema.decodeTo<S>(record)),
      })),
    ),
  };
}

/**
 * Build a query for one page of records. Each entry includes its URI,
 * CID, and decoded `value`. The page size defaults to 50. The client
 * accepts integer limits from 1 to 100.
 *
 * **When to use**
 *
 * Choose this query to save a cursor between requests. Pass the cursor
 * back unchanged with the same repository, collection, and ordering.
 * An empty page can still have a cursor. {@link streamRecords} follows
 * the cursor until the PDS omits it.
 *
 * **Example** (Resume a page of posts)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Repo, XrpcClient } from "@effect-atproto/core";
 *
 * const posts = Repo.listRecords(Schema.Struct({ text: Schema.String }));
 *
 * const page = (cursor: string) =>
 *   XrpcClient.query(posts, {
 *     origin: "https://pds.example.com",
 *     params: {
 *       repo: "alice.example.com",
 *       collection: "app.bsky.feed.post",
 *       limit: 25,
 *       cursor,
 *     },
 *   });
 * ```
 */
export function listRecords<S extends CollectionDefinition["record"]>(
  record: S & (Types.IsUnion<S> extends true ? never : unknown),
) {
  requireField(record, "record");

  return {
    ...list,
    output: Xrpc.json(
      list.output.schema.mapFields((fields) => ({
        ...fields,
        records: Schema.Array(
          fields.records.value.mapFields((entry) => ({
            ...entry,
            uri: recordUri,
            value: entry.value.pipe(Schema.decodeTo<S>(record)),
          })),
        ),
      })),
    ),
  };
}

/**
 * The PDS returned a cursor that {@link streamRecords} already used in
 * this run. The `cursor` field identifies the repeated value, which can
 * also be the starting cursor. The error tag is `RepoRepeatedCursor`.
 */
export class RepeatedCursor extends Data.TaggedError("RepoRepeatedCursor")<{
  readonly cursor: string;
}> {}

/**
 * Stream a collection's decoded records in the order the PDS returns
 * them. Pass a query from {@link listRecords} or {@link endpoints}. A bound
 * query checks the collection and returned record keys on every page.
 * The stream needs {@link XrpcClient.Client} and the query's schema services.
 *
 * **Details**
 *
 * Each run starts at `params.cursor` or the first page. The stream
 * fetches pages on demand and continues through empty pages with a cursor.
 * The query must accept every cursor its response can return.
 * If a cursor repeats, the stream fails with {@link RepeatedCursor}
 * before it emits any records from that page.
 *
 * **Example** (Read up to ten post texts, four records per request)
 *
 * ```ts
 * import { Schema, Stream } from "effect";
 * import { Repo } from "@effect-atproto/core";
 *
 * const posts = Repo.listRecords(Schema.Struct({ text: Schema.String }));
 * const preview = Repo.streamRecords(posts, {
 *   origin: "https://pds.example.com",
 *   params: {
 *     repo: "alice.example.com",
 *     collection: "app.bsky.feed.post",
 *     limit: 4,
 *   },
 * }).pipe(
 *   Stream.take(10),
 *   Stream.map(({ value }) => value.text),
 *   Stream.runCollect,
 * );
 * ```
 */
export function streamRecords<
  P extends (typeof list.params)["~type.make.in"],
  A,
  R,
  EncodeR,
  Code extends string = never,
>(
  endpoint: Xrpc.Query<
    typeof list.nsid,
    {
      readonly errors?: ReadonlyArray<Code>;
      readonly params: Schema.Codec<unknown, unknown, unknown, EncodeR> & {
        readonly "~type.make.in": P;
      };
      readonly output: Xrpc.Json<
        Schema.Codec<
          {
            readonly records: ReadonlyArray<A>;
            readonly cursor?: NoInfer<P["cursor" & keyof P]>;
          },
          unknown,
          R,
          unknown
        >
      >;
    }
  >,
  options: {
    readonly origin: string;
    readonly params: NoInfer<P>;
  },
) {
  const { origin, params } = options;

  return Stream.suspend(() => {
    const seen = new Set<string>();

    return Stream.paginate(
      params.cursor,
      Effect.fnUntraced(function* (cursor: typeof params.cursor) {
        if (cursor !== undefined) seen.add(cursor);

        const page = yield* XrpcClient.query(endpoint, {
          origin,
          params: cursor === undefined ? params : { ...params, cursor },
        });

        if (page.cursor !== undefined && seen.has(page.cursor))
          return yield* new RepeatedCursor({ cursor: page.cursor });

        return [page.records, Option.fromNullishOr(page.cursor)] as const;
      }),
    );
  });
}

/**
 * Build a procedure to create a record. The schema must encode a JSON
 * object with a collection NSID in `$type`. Encode binary fields and CID
 * links as JSON `$bytes` and `$link` objects.
 *
 * **Details**
 *
 * The caller supplies authorization for the account and collection.
 * Pass the repository head CID as `swapCommit` to reject the write if
 * another commit has changed the repository. The endpoint declares
 * `InvalidSwap` for a failed precondition.
 *
 * **Example** (Create a note with a server-generated key)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Repo, type XrpcClient } from "@effect-atproto/core";
 *
 * const collection = "com.example.note";
 * const create = Repo.createRecord(Schema.Struct({
 *   $type: Schema.Literal(collection),
 *   text: Schema.String,
 * }));
 *
 * const addNote = (client: XrpcClient.SessionClient, text: string) =>
 *   client.procedure(create, {
 *     input: {
 *       repo: "alice.example.com",
 *       collection,
 *       record: { $type: collection, text },
 *     },
 *   });
 * ```
 */
export function createRecord<S extends CollectionDefinition["record"]>(
  record: S & (Types.IsUnion<S> extends true ? never : unknown),
) {
  requireField(record, "record");

  return {
    ...create,
    input: Xrpc.json(
      create.input.schema.mapFields((fields) => ({
        ...fields,
        record: writeRecord.pipe(Schema.decodeTo<S>(record)),
      })),
    ),
    output: Xrpc.json(
      create.output.schema.mapFields((fields) => ({
        ...fields,
        uri: recordUri,
      })),
    ),
  };
}

/**
 * Build a procedure to create or replace a record at a fixed key.
 * The schema must encode an object with a collection `$type`.
 *
 * **Details**
 *
 * A CID in `swapRecord` requires the stored record to match that version.
 * A value of `null` requires an unused key. Omitting the field skips
 * the record version check. The independent `swapCommit` condition
 * checks the repository head.
 *
 * **Example** (Create a singleton only if its key is free)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Repo, type XrpcClient } from "@effect-atproto/core";
 *
 * const collection = "com.example.settings";
 * const put = Repo.putRecord(Schema.Struct({
 *   $type: Schema.Literal(collection),
 *   theme: Schema.String,
 * }));
 *
 * const initialize = (client: XrpcClient.SessionClient) =>
 *   client.procedure(put, {
 *     input: {
 *       repo: "alice.example.com",
 *       collection,
 *       rkey: "self",
 *       swapRecord: null,
 *       record: { $type: collection, theme: "dark" },
 *     },
 *   });
 * ```
 */
export function putRecord<S extends CollectionDefinition["record"]>(
  record: S & (Types.IsUnion<S> extends true ? never : unknown),
) {
  requireField(record, "record");

  return {
    ...put,
    input: Xrpc.json(
      put.input.schema.mapFields((fields) => ({
        ...fields,
        record: writeRecord.pipe(Schema.decodeTo<S>(record)),
      })),
    ),
    output: Xrpc.json(
      put.output.schema.mapFields((fields) => ({ ...fields, uri: recordUri })),
    ),
  };
}

/**
 * Delete a record by repository, collection, and key. Pass its CID
 * as `swapRecord` to protect a newer edit from deletion. The response
 * can omit `commit` when the record was already absent.
 *
 * **Example** (Delete a note only if it is unchanged)
 *
 * ```ts
 * import { Repo, type Syntax, type XrpcClient } from "@effect-atproto/core";
 *
 * const remove = (client: XrpcClient.SessionClient, rkey: string, cid: Syntax.Cid) =>
 *   client.procedure(Repo.deleteRecord, {
 *     input: {
 *       repo: "alice.example.com",
 *       collection: "com.example.note",
 *       rkey,
 *       swapRecord: cid,
 *     },
 *   });
 * ```
 */
export const deleteRecord = registry["com.atproto.repo.deleteRecord"];

const apply = registry["com.atproto.repo.applyWrites"];
const { results } = apply.output.schema.fields;
const result = results.schema.value;
const [created, updated, deleted] = result.to.members;

const batchResult = result.from.pipe(
  Schema.decodeTo(
    Schema.Union([
      Schema.StructWithRest(
        created.schema.mapFields((fields) => ({ ...fields, uri: recordUri })),
        created.records,
      ),
      Schema.StructWithRest(
        updated.schema.mapFields((fields) => ({ ...fields, uri: recordUri })),
        updated.records,
      ),
      deleted,
    ]),
  ),
);

/**
 * Send creates, updates, and deletes in one repository transaction.
 * The PDS must support `com.atproto.repo.applyWrites`. The optional
 * `swapCommit` field requires a specific repository head. Create and
 * update results include a complete {@link AtUri.Record} address.
 *
 * **Gotchas**
 *
 * Each operation has its own `$type`. Creates and updates carry the
 * record in `value`. The descriptor checks the operation tags and
 * JSON structure. The caller supplies any collection-specific checks
 * needed before sending the batch.
 *
 * **Example** (Check a batch before submitting it)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Repo } from "@effect-atproto/core";
 *
 * const collection = "com.example.note";
 * const batch = Schema.decodeUnknownSync(Repo.applyWrites.input.schema)({
 *   repo: "alice.example.com",
 *   writes: [
 *     {
 *       $type: "com.atproto.repo.applyWrites#create",
 *       collection,
 *       value: { $type: collection, text: "Revised note" },
 *     },
 *     {
 *       $type: "com.atproto.repo.applyWrites#delete",
 *       collection,
 *       rkey: "draft",
 *     },
 *   ],
 * });
 * ```
 */
export const applyWrites = {
  ...apply,
  output: Xrpc.json(
    apply.output.schema.mapFields((fields) => ({
      ...fields,
      results: Schema.optionalKey(Schema.Array(batchResult)),
    })),
  ),
};

/**
 * Upload a file to the account's PDS and receive a {@link Lexicon.BlobRef}.
 * Provide an authenticated transport and a concrete `contentType`.
 *
 * **Details**
 *
 * Save the returned `blob` in a record before the temporary upload expires.
 * The PDS controls storage, publication and cleanup. Use {@link Sync.getBlob}
 * to download a published file by DID and `blob.ref.$link`.
 *
 * **Example** (Upload an image with an authenticated client)
 *
 * ```ts
 * import { Stream } from "effect";
 * import { Repo, type XrpcClient } from "@effect-atproto/core";
 *
 * const upload = (client: XrpcClient.Client["Service"], origin: string, png: Uint8Array) =>
 *   client.procedure(Repo.uploadBlob, {
 *     origin,
 *     input: { contentType: "image/png", body: Stream.make(png) },
 *   });
 * ```
 */
export const uploadBlob = registry["com.atproto.repo.uploadBlob"];

function collectionUri(nsid: string, rkey: CollectionDefinition["key"]) {
  // Custom keys compose RecordKey with a codec. Guard its wire shape
  // synchronously, then run the full codec in both directions below.
  const isWireKey = Schema.is(Schema.toEncoded("to" in rkey ? rkey.to : rkey));
  const decodeKey = Schema.decodeUnknownEffect(rkey);

  const checkKey = SchemaGetter.checkEffect((value: recordUri) =>
    Option.match(parseRecordUri(value), {
      onNone: () => Effect.succeed(false),
      onSome: (parts) => Effect.isSuccess(decodeKey(parts.rkey)),
    }),
  );

  return recordUri
    .check(
      Schema.makeFilter(
        (value) =>
          Option.exists(
            parseRecordUri(value),
            (parts) => parts.collection === nsid && isWireKey(parts.rkey),
          ),
        { description: `a record URI in ${nsid}` },
      ),
    )
    .pipe(Schema.decode({ decode: checkKey, encode: checkKey }));
}

type Bound<C extends CollectionDefinition> = ReturnType<
  typeof makeEndpoints<C>
>;

// The object intersection preserves the alias in emitted groups. Indexing
// directly keeps each descriptor intact when K names more than one operation.
/**
 * A descriptor from {@link endpoints}, selected by operation name.
 * For example, `Repo.Endpoint<typeof profile, "getRecord">` carries the
 * profile's collection NSID, key schema and decoded record type.
 * With a union of operation names, narrow on `_tag` or `nsid`.
 */
export type Endpoint<
  C extends CollectionDefinition,
  K extends keyof Bound<C>,
> = Bound<C>[K] & object;

/**
 * The five descriptors returned by {@link endpoints} for one collection.
 * Use `Repo.Endpoints<typeof profile>` for the whole set or {@link Endpoint}
 * for one query or procedure.
 */
export type Endpoints<C extends CollectionDefinition> = {
  [K in keyof Bound<C>]: Endpoint<C, K>;
};

/**
 * Build get, list, create, put, and delete descriptors for a definition
 * from {@link Lexicon.collection}. Pass the definition's `nsid` in each
 * request's collection field. The descriptors check request keys and
 * the collection and key in returned record URIs. `Schema.is` checks the
 * URI and the key's wire shape. Encode or decode the response to run
 * transformations and asynchronous key checks.
 *
 * **Gotchas**
 *
 * A create request needs an explicit `rkey` when you supply a key schema.
 * Use `"tid"` or `"any"` in {@link Lexicon.collection} to allow a generated key.
 * Choose one collection and one key rule before binding. To accept several
 * keys, pass a single `Schema.Union` as the key rule.
 *
 * **Example** (Rename a profile without losing extra fields)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Lexicon, Repo, type XrpcClient } from "@effect-atproto/core";
 *
 * const profile = Lexicon.collection("app.bsky.actor.profile", {
 *   key: Schema.Literal("self"),
 *   fields: { displayName: Schema.optionalKey(Schema.String) },
 * });
 * const { getRecord, putRecord } = Repo.endpoints(profile);
 *
 * const rename = (client: XrpcClient.SessionClient, displayName: string) =>
 *   Effect.gen(function* () {
 *     const params = {
 *       repo: "alice.example.com",
 *       collection: profile.nsid,
 *       rkey: "self",
 *     } as const;
 *     const current = yield* client.query(getRecord, { params });
 *     if (current.cid === undefined) return yield* Effect.fail("Missing CID");
 *
 *     return yield* client.procedure(putRecord, {
 *       input: {
 *         ...params,
 *         swapRecord: current.cid,
 *         record: { ...current.value, displayName },
 *       },
 *     });
 *   });
 * ```
 */
export function endpoints<const C extends CollectionDefinition>(
  definition: C &
    (true extends
      | Types.IsUnion<C>
      | Types.IsUnion<C["nsid"]>
      | Types.IsUnion<C["key"]>
      | Types.IsUnion<C["createKey"]>
      ? never
      : unknown),
): Endpoints<C> {
  if (!isCollection(definition))
    return invalidDefinition("Expected a Lexicon.collection definition.");

  return makeEndpoints<C>(definition);
}

// Pick preserves each concrete field type when destructuring the definition.
function makeEndpoints<C extends CollectionDefinition>(
  definition: Pick<C, keyof CollectionDefinition>,
) {
  const { nsid, key: rkey, record } = definition;
  const collectionSchema = Schema.Literal(nsid);
  const uri = collectionUri(nsid, rkey);

  const read = getRecord(record);
  const page = listRecords(record);
  const insert = createRecord(record);
  const upsert = putRecord(record);

  return {
    getRecord: {
      ...read,
      params: read.params.mapFields((fields) => ({
        ...fields,
        collection: collectionSchema,
        rkey,
      })),
      output: Xrpc.json(
        read.output.schema.mapFields((fields) => ({ ...fields, uri })),
      ),
    },
    listRecords: {
      ...page,
      params: page.params.mapFields((fields) => ({
        ...fields,
        collection: collectionSchema,
      })),
      output: Xrpc.json(
        page.output.schema.mapFields((fields) => ({
          ...fields,
          records: Schema.Array(
            fields.records.value.mapFields((entry) => ({ ...entry, uri })),
          ),
        })),
      ),
    },
    createRecord: {
      ...insert,
      input: Xrpc.json(
        insert.input.schema.mapFields((fields) => ({
          ...fields,
          collection: collectionSchema,
          rkey: definition.createKey,
        })),
      ),
      output: Xrpc.json(
        insert.output.schema.mapFields((fields) => ({ ...fields, uri })),
      ),
    },
    putRecord: {
      ...upsert,
      input: Xrpc.json(
        upsert.input.schema.mapFields((fields) => ({
          ...fields,
          collection: collectionSchema,
          rkey,
        })),
      ),
      output: Xrpc.json(
        upsert.output.schema.mapFields((fields) => ({ ...fields, uri })),
      ),
    },
    deleteRecord: {
      ...deleteRecord,
      input: Xrpc.json(
        deleteRecord.input.schema.mapFields((fields) => ({
          ...fields,
          collection: collectionSchema,
          rkey,
        })),
      ),
    },
  };
}
