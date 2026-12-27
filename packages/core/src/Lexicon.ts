/**
 * Build Effect schemas for records and unions identified by a Lexicon
 * `$type`. Use {@link typedObject} to declare a variant and
 * {@link openUnion} to support variants that other clients may add.
 * Define a record and its key rule with {@link collection}. Validate
 * JSON wire values with {@link JsonObject} or {@link JsonValue}.
 *
 * ## Quickstart
 *
 * **Example** (Read a list containing a new kind of embed)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "@effect-atproto/core";
 *
 * const Image = Lexicon.typedObject("com.example.embed#image", {
 *   alt: Schema.String,
 * });
 * const Embeds = Schema.Array(Lexicon.openUnion([Image]));
 * const embeds = Schema.decodeUnknownSync(Embeds)([
 *   { $type: "com.example.embed#image", alt: "Sand dunes" },
 *   { $type: "com.example.embed#audio", duration: 18 },
 * ]);
 *
 * for (const embed of embeds) {
 *   if (Schema.is(Image)(embed)) console.log(embed.alt);
 * }
 * ```
 */

import { invalidDefinition, requireField } from "./internal/definition.js";
import { matchContentType } from "./internal/bytes.js";
import { isRawCidString } from "./internal/cid.js";
import {
  Array as Arr,
  ByteSize,
  Option,
  Predicate,
  Record as Rec,
  Schema,
  String as Text,
  type Types,
} from "effect";
import { Cid, Nsid, RecordKey, Tid } from "./Syntax.js";

const isNsid = Schema.is(Nsid);

function validTag(tag: string) {
  const [nsid, fragment, extra] = Text.split(tag, "#");

  return (
    isNsid(nsid) &&
    extra === undefined &&
    (fragment === undefined ||
      (fragment !== "main" && /^[A-Za-z][A-Za-z0-9_]*$/.test(fragment)))
  );
}

const extensions = Schema.Record(Schema.String, Schema.Unknown);

/**
 * The schema returned by {@link typedObject}. Its `$type` field matches
 * the literal tag, and fields outside the declared shape survive a round
 * trip through the codec.
 */
export type TypedObject<
  Tag extends string,
  Fields extends Schema.Struct.Fields,
> = Schema.StructWithRest<
  Schema.Struct<Fields & { readonly $type: Schema.Literal<Tag> }>,
  readonly [typeof extensions]
>;

/**
 * Require a literal `$type` and preserve additional fields during decoding
 * and encoding. Use the bare NSID for a main definition or append a
 * fragment such as `#image` for a named definition. The resulting
 * {@link TypedObject} can be a member of an {@link openUnion}.
 *
 * **Gotchas**
 *
 * The constructor throws if the discriminator is invalid, if it ends
 * in `#main` or if `fields` declares its own `$type`. Pass the tag once
 * as the first argument.
 *
 * **Example** (Keep an extension when editing a known field)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "@effect-atproto/core";
 *
 * const Link = Lexicon.typedObject("com.example.link", { url: Schema.String });
 * const link = Schema.decodeUnknownSync(Link)({
 *   $type: "com.example.link",
 *   url: "https://example.com",
 *   title: "News",
 * });
 * const edited = Schema.encodeSync(Link)({ ...link, url: "https://example.org" });
 * console.log(edited["title"]); // News
 * ```
 */
export function typedObject<
  const Tag extends string,
  const Fields extends Schema.Struct.Fields,
>(tag: Tag, fields: Fields): TypedObject<Tag, Fields> {
  if (!validTag(tag) || "$type" in fields)
    return invalidDefinition("Expected one canonical Lexicon $type.");

  return Schema.StructWithRest(
    Schema.Struct({ ...fields, $type: Schema.Literal(tag) }),
    [extensions],
  );
}

type Member = Schema.Top & {
  readonly schema: {
    readonly fields: { readonly $type: Schema.Literal<string> };
  };
};

/**
 * Accept future typed objects while requiring known tags to satisfy
 * their member schemas. Use {@link typedObject} for the members and
 * `Schema.Union` when you want to reject unknown tags.
 *
 * **Details**
 *
 * An unknown tag must still be a valid Lexicon discriminator. Its fields
 * are preserved for the enclosing JSON or CBOR codec to validate.
 * Future tags are checked against this union when decoding and encoding.
 * Use `Schema.is(member)` to narrow values to a specific variant.
 * Duplicate tags throw when constructing the union.
 *
 * **Example** (Distinguish a new variant from a malformed known one)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "@effect-atproto/core";
 *
 * const Embed = Lexicon.openUnion([
 *   Lexicon.typedObject("com.example.embed#image", { alt: Schema.String }),
 * ]);
 * const accepts = Schema.is(Embed);
 * console.log(accepts({ $type: "com.example.embed#video" })); // true
 * console.log(accepts({ $type: "com.example.embed#image" })); // false
 * ```
 */
export function openUnion<const Members extends ReadonlyArray<Member>>(
  members: Members,
) {
  const known = new Set(
    Arr.map(members, ({ schema }) => schema.fields.$type.literal),
  );

  if (known.size !== members.length)
    return invalidDefinition("Duplicate Lexicon union tag.");

  const future = Schema.StructWithRest(
    Schema.Struct({
      $type: Schema.String.check(
        Schema.makeFilter((tag) => validTag(tag) && !known.has(tag), {
          description: "a future Lexicon variant",
        }),
      ).pipe(Schema.brand("~effect-atproto/core/Lexicon/FutureTag")),
    }),
    [extensions],
  );

  return Schema.Union([...members, future]);
}

type RequiredSchema = Schema.Top & {
  readonly "~type.optionality": "required";
  readonly "~encoded.optionality": "required";
};

type KeyRule = "tid" | "any" | (Schema.Codec<string, string> & RequiredSchema);

type CollectionKey<Key extends KeyRule> =
  Key extends Schema.Codec<string>
    ? Schema.compose<Key, typeof RecordKey>
    : Key extends "tid"
      ? typeof Tid
      : typeof RecordKey;

interface KeySchemas<Key extends KeyRule> {
  readonly key: CollectionKey<Key>;
  readonly createKey: Key extends "tid" | "any"
    ? Schema.optionalKey<CollectionKey<Key>>
    : CollectionKey<Key>;
}

const CollectionTypeId = "~effect-atproto/core/Lexicon/Collection";

// The marker lives on the prototype so a spread copy with weaker rules
// cannot be bound. Its name is stable across package entry points.
class Definition {
  [CollectionTypeId](): typeof CollectionTypeId {
    return CollectionTypeId;
  }
}

/**
 * A collection built with {@link collection}, including definitions with
 * a custom record codec. The key rule applies to both creates and updates.
 */
export interface CollectionDefinition<
  Id extends string = string,
  Key extends KeyRule = KeyRule,
  S extends RequiredSchema = RequiredSchema,
>
  extends KeySchemas<Key>, Definition {
  readonly nsid: Id;
  readonly record: S;
}

/**
 * Check whether a value is a definition created by {@link collection}.
 */
export function isCollection(value: unknown): value is CollectionDefinition {
  return (
    Predicate.hasProperty(value, CollectionTypeId) &&
    Predicate.isFunction(value[CollectionTypeId]) &&
    !Rec.has(value, CollectionTypeId)
  );
}

/**
 * The definition returned by {@link collection}. The NSID is the record's
 * literal `$type`. The `key` schema checks existing keys, while `createKey`
 * lets callers omit the key when the PDS can generate it.
 *
 * Pass the definition to {@link Repo.endpoints} to bind the repository
 * operations to this key rule and record schema.
 */
export type Collection<
  Id extends string,
  Key extends KeyRule,
  Fields extends Schema.Struct.Fields,
> = CollectionDefinition<Id, Key, TypedObject<Id, Fields>>;

function keySchemas<Key extends KeyRule>(rule: Key): KeySchemas<Key>;
function keySchemas(rule: KeyRule) {
  if (rule === "tid" || rule === "any") {
    const key = rule === "tid" ? Tid : RecordKey;

    return { key, createKey: Schema.optionalKey(key) };
  }

  requireField(rule, "collection key");

  const key = RecordKey.pipe(Schema.decodeTo(rule));

  return { key, createKey: key };
}

/**
 * Bind a collection NSID to a key rule and a record with a required
 * `$type`. Pass `fields` to preserve extra fields with {@link typedObject},
 * or pass `record` to supply the entire record codec.
 *
 * **Details**
 *
 * Use `key: "tid"` for timestamp identifiers or `key: "any"` for any
 * {@link Syntax.RecordKey}. Both let the PDS generate a key on create.
 * Pass a schema such as {@link Syntax.Nsid} or `Schema.Literal("self")`
 * to require an explicit key. The schema runs after the record key check.
 * {@link Repo.endpoints} uses `createKey` for creates and `key` elsewhere.
 *
 * A custom codec controls how extra fields are handled. The definition
 * checks the wire `$type` before decoding and after encoding, and keeps the
 * services required by the codec in each direction.
 *
 * **Gotchas**
 *
 * Key and record schemas must require the field when decoding and encoding.
 * Use `Schema.Union` for alternatives or select one complete definition.
 * An invalid NSID, an optional key or record codec, or a `$type` in `fields`
 * throws when you define the collection. Supply `$type: definition.nsid` on each
 * record. The JSON or CBOR transport validates the surrounding AT data model.
 *
 * **Example** (Define a singleton profile)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon, Repo } from "@effect-atproto/core";
 *
 * const profile = Lexicon.collection("app.bsky.actor.profile", {
 *   key: Schema.Literal("self"),
 *   fields: { displayName: Schema.optionalKey(Schema.String) },
 * });
 * const { getRecord } = Repo.endpoints(profile);
 * ```
 */
export function collection<
  const Id extends string,
  Key extends KeyRule,
  const Fields extends Schema.Struct.Fields,
>(
  nsid: Id & (Types.IsUnion<Id> extends true ? never : unknown),
  options: {
    readonly key: Key;
    readonly fields: Fields;
    readonly record?: never;
  },
): Collection<Id, Key, Fields>;
export function collection<
  const Id extends string,
  Key extends KeyRule,
  S extends RequiredSchema & { readonly Type: { readonly $type: NoInfer<Id> } },
>(
  nsid: Id & (Types.IsUnion<Id> extends true ? never : unknown),
  options: {
    readonly key: Key;
    readonly record: S & (Types.IsUnion<S> extends true ? never : unknown);
    readonly fields?: never;
  },
): CollectionDefinition<Id, Key, Schema.compose<S, typeof extensions>>;
export function collection(
  nsid: string,
  options: { readonly key: KeyRule } & (
    | { readonly fields: Schema.Struct.Fields }
    | { readonly record: RequiredSchema }
  ),
): CollectionDefinition {
  if (!isNsid(nsid)) return invalidDefinition("Invalid collection NSID.");

  if ("record" in options) requireField(options.record, "record");

  const record =
    "record" in options
      ? extensions
          .check(
            Schema.makeFilter((value) => value["$type"] === nsid, {
              description: "a record with the collection NSID as $type",
            }),
          )
          .pipe(Schema.decodeTo(options.record))
      : typedObject(nsid, options.fields);

  return Object.freeze(
    Object.assign(new Definition(), {
      nsid,
      ...keySchemas(options.key),
      record,
    }),
  );
}

const base64 = Schema.String.check(
  Schema.isPattern(/^[0-9A-Za-z+/]*={0,2}$/),
  Schema.makeFilter(
    (value) => {
      const data = Text.replace(value, /={1,2}$/, "");

      const padding = value.length - data.length;
      const remainder = data.length % 4;

      return padding === 0 ? remainder !== 1 : remainder + padding === 4;
    },
    { description: "standard base64 with optional padding" },
  ),
);

const isStandardBase64 = Schema.is(base64);
const isCid = Schema.is(Cid);
const isInt = Schema.is(Schema.Int);
const isTypedValue = Schema.is(Schema.NonEmptyString);
const isNatural = Schema.is(Schema.Natural);

const isMap = (value: Schema.Json): value is Schema.JsonObject =>
  Predicate.isObject(value);

const isList = (value: Schema.Json): value is Schema.JsonArray =>
  Arr.isArray(value);

const isBytes = (value: Schema.JsonObject): boolean =>
  Rec.keys<string, Schema.Json>(value).length === 1 &&
  Rec.has<string, Schema.Json>(value, "$bytes") &&
  isStandardBase64(value["$bytes"]);

const isLink = (value: Schema.JsonObject): value is { readonly $link: Cid } =>
  Rec.keys<string, Schema.Json>(value).length === 1 &&
  Rec.has<string, Schema.Json>(value, "$link") &&
  isCid(value["$link"]);

/**
 * A JSON reference to a file stored by the PDS. Pass `ref.$link` to
 * {@link Sync.getBlob} with the account DID to fetch the bytes.
 */
export type BlobRef = {
  readonly $type: "blob";
  readonly ref: { readonly $link: Cid };
  readonly mimeType: string;
  readonly size: number;
};

const isBlob = (value: Schema.JsonObject): value is BlobRef => {
  const ref = value["ref"];

  return (
    Rec.keys<string, Schema.Json>(value).length === 4 &&
    value["$type"] === "blob" &&
    isTypedValue(value["mimeType"]) &&
    isNatural(value["size"]) &&
    ref !== undefined &&
    isMap(ref) &&
    isLink(ref) &&
    isRawCidString(ref.$link)
  );
};

/**
 * Validate a {@link BlobRef} with a raw CID and optional Lexicon limits.
 * `accept` matches MIME types such as `image/png` or `image/*`. `maxSize`
 * is inclusive, in bytes. The PDS checks the file when a record references it.
 *
 * **Example** (Check an image before attaching it to a record)
 *
 * ```ts
 * import { ByteSize, Schema } from "effect";
 * import { Lexicon } from "@effect-atproto/core";
 *
 * const accepts = Schema.is(Lexicon.blob({ accept: ["image/*"], maxSize: ByteSize.megabytes(2) }));
 * ```
 */
export function blob({
  accept,
  maxSize,
}: {
  readonly accept?: ReadonlyArray<string>;
  readonly maxSize?: ByteSize.Input;
} = {}) {
  const limit =
    maxSize === undefined
      ? undefined
      : ByteSize.fromInput(maxSize).pipe(
          Option.getOrElse(() => invalidDefinition("Invalid blob byte limit.")),
        );

  return Schema.Json.pipe(
    Schema.refine(
      (value): value is BlobRef =>
        isMap(value) &&
        isBlob(value) &&
        (limit === undefined ||
          ByteSize.isLessThanOrEqualTo(ByteSize.bytes(value.size), limit)) &&
        (accept === undefined ||
          Arr.some(accept, (type) => matchContentType(type, value.mimeType))),
      { expected: "a blob reference matching the Lexicon" },
    ),
  );
}

function isLexiconValue(value: Schema.Json) {
  const pending = [value];
  const visited = new WeakSet<object>();

  while (pending.length > 0) {
    const node = pending.pop();

    if (Predicate.isNumber(node) && !isInt(node)) return false;

    if (
      node === undefined ||
      (!isMap(node) && !isList(node)) ||
      visited.has(node)
    )
      continue;

    visited.add(node);

    if (isList(node)) {
      Arr.forEach(node, (entry) => {
        pending.push(entry);
      });

      continue;
    }

    if (Rec.has<string, Schema.Json>(node, "$bytes")) {
      if (!isBytes(node)) return false;

      continue;
    }

    if (Rec.has<string, Schema.Json>(node, "$link")) {
      if (!isLink(node)) return false;

      continue;
    }

    if (Rec.has<string, Schema.Json>(node, "$type")) {
      if (!isTypedValue(node["$type"])) return false;

      if (node["$type"] === "blob" && !isBlob(node)) return false;
    }

    Arr.forEach(Rec.values(node), (entry) => {
      pending.push(entry);
    });
  }

  return true;
}

/**
 * Validate an AT Protocol JSON value, including nested lists, links, bytes
 * and blobs. Numbers must be safe JavaScript integers. Decoding keeps the
 * wire representation intact.
 *
 * **Details**
 *
 * A `$bytes` or `$link` object has exactly one field. Bytes use standard
 * base64 with optional padding. A link contains a {@link Syntax.Cid}
 * string. A blob has `$type` set to `"blob"`, a raw CID link in `ref`,
 * a nonempty `mimeType` and a nonnegative integer `size`.
 *
 * **Example** (Check a blob reference before sending it)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "@effect-atproto/core";
 *
 * const blob = Schema.decodeUnknownSync(Lexicon.JsonValue)({
 *   $type: "blob",
 *   ref: { $link: "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe" },
 *   mimeType: "application/octet-stream",
 *   size: 3,
 * });
 * ```
 */
export const JsonValue = Schema.Json.check(
  Schema.makeFilter(isLexiconValue, {
    description: "an AT Protocol JSON value",
  }),
);

/**
 * A wire value checked by {@link JsonValue}. Links and bytes are still
 * JSON objects. To turn the CID in a link into a native value, decode
 * its `$link` field with {@link LexCbor.CidLinkFromString}.
 */
export type JsonValue = typeof JsonValue.Type;

/**
 * Validate a Lexicon `unknown` field as an open JSON object. Its fields
 * may contain any {@link JsonValue}, including compound links, bytes and
 * blobs.
 *
 * **Gotchas**
 *
 * The root must be an ordinary map. A byte string, link or blob can appear
 * inside that map but fails validation on its own.
 *
 * **Example** (Check where a byte string is allowed)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "@effect-atproto/core";
 *
 * const accepts = Schema.is(Lexicon.JsonObject);
 * const bytes = { $bytes: "AP8=" };
 * console.log(accepts({ payload: bytes })); // true
 * console.log(accepts(bytes)); // false
 * ```
 */
export const JsonObject = JsonValue.pipe(
  Schema.refine(
    (value): value is Schema.JsonObject =>
      isMap(value) &&
      !Rec.has<string, Schema.Json>(value, "$link") &&
      !Rec.has<string, Schema.Json>(value, "$bytes") &&
      value["$type"] !== "blob",
    { expected: "an AT Protocol JSON map" },
  ),
);

/**
 * An open JSON map checked by {@link JsonObject}. Decode the fields you
 * need with a more specific schema before using them.
 */
export type JsonObject = typeof JsonObject.Type;
