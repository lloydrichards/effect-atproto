/**
 * Build Effect schemas for records and unions identified by a Lexicon
 * `$type`. Use {@link typedObject} to declare a variant and
 * {@link openUnion} to support variants that other clients may add.
 * Define a record and its key rule with {@link collection}. Validate
 * JSON wire values with {@link JsonObject} or {@link JsonValue}. Use
 * {@link NativeValue} to decode bytes and CID links recursively.
 *
 * ## Quickstart
 *
 * **Example** (Read a list containing a new kind of embed)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "effect-atproto";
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
import { isMap as isDataMap, isText } from "./internal/dataModel.js";
import { isRawCidString } from "./internal/cid.js";
import {
  Array as Arr,
  ByteSize,
  Effect,
  Option,
  Predicate,
  Record as Rec,
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
  SchemaParser,
  String as Text,
  type Types,
} from "effect";
import { Cid, Nsid, RecordKey, Tid } from "./Syntax.js";
import { CidLink, CidLinkFromString } from "./LexCbor.js";

const isNativeLink = Schema.is(CidLink);
const isNsid = Schema.is(Nsid);

function validTag(tag: string) {
  const [nsid, fragment, extra] = Text.split(tag, "#");

  return (
    isNsid(nsid) &&
    extra === undefined &&
    (fragment === undefined ||
      (fragment !== "main" && /^[A-Za-z][A-Za-z0-9_-]*$/.test(fragment)))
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
 * import { Lexicon } from "effect-atproto";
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
 * Each known member keeps its own checks and transformations. For an
 * unknown tag, the default preserves fields for the enclosing transport.
 * Set `fallback` to {@link JsonValue} to validate future fields as JSON
 * or {@link NativeValue} to decode native bytes, links and blobs. Pair
 * the latter with {@link nativeTypedObject} for consistent extra fields.
 * Future tags are checked against this union when decoding and encoding.
 * Use `Schema.is(member)` to narrow values to a specific variant.
 * Duplicate tags throw when constructing the union.
 *
 * **Example** (Distinguish a new variant from a malformed known one)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "effect-atproto";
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
): Schema.Union<
  readonly [
    ...Members,
    Schema.StructWithRest<
      Schema.Struct<ReturnType<typeof futureFields>>,
      readonly [typeof extensions]
    >,
  ]
>;
export function openUnion<
  const Members extends ReadonlyArray<Member>,
  R extends Rest,
>(
  members: Members,
  options: { readonly fallback: R },
): Schema.Union<
  readonly [...Members, ObjectCodec<ReturnType<typeof futureFields>, R>]
>;
export function openUnion(
  members: ReadonlyArray<Member>,
  options?: { readonly fallback: Rest },
) {
  const fields = futureFields(members);

  const future =
    options === undefined
      ? Schema.StructWithRest(Schema.Struct(fields), [extensions])
      : makeObject(fields, options.fallback);

  return Schema.Union([...members, future]);
}

function futureFields(members: ReadonlyArray<Member>) {
  const known = new Set(
    Arr.map(members, ({ schema }) => schema.fields.$type.literal),
  );

  if (known.size !== members.length)
    return invalidDefinition("Duplicate Lexicon union tag.");

  return {
    $type: Schema.String.check(
      Schema.makeFilter((tag) => validTag(tag) && !known.has(tag), {
        description: "a future Lexicon variant",
      }),
    ).pipe(Schema.brand("~effect-atproto/core/Lexicon/FutureTag")),
  } as const;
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
 * or pass `record` to supply a custom codec. Pass a tagged {@link object}
 * as `tagged` to reuse its literal discriminator and field metadata.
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
 * import { Lexicon, Repo } from "effect-atproto";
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
  S extends Member &
    RequiredSchema & {
      readonly Type: { readonly $type: NoInfer<Id> };
      readonly Encoded: { readonly $type: NoInfer<Id> };
    },
>(
  nsid: Id & (Types.IsUnion<Id> extends true ? never : unknown),
  options: {
    readonly key: Key;
    readonly tagged: S & (Types.IsUnion<S> extends true ? never : unknown);
    readonly fields?: never;
    readonly record?: never;
  },
): CollectionDefinition<Id, Key, S>;
export function collection<
  const Id extends string,
  Key extends KeyRule,
  const Fields extends Schema.Struct.Fields,
>(
  nsid: Id & (Types.IsUnion<Id> extends true ? never : unknown),
  options: {
    readonly key: Key;
    readonly fields: Fields;
    readonly tagged?: never;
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
    readonly tagged?: never;
    readonly fields?: never;
  },
): CollectionDefinition<Id, Key, Schema.compose<S, typeof extensions>>;
export function collection(
  nsid: string,
  options: { readonly key: KeyRule } & (
    | { readonly fields: Schema.Struct.Fields }
    | { readonly tagged: RequiredSchema & Member }
    | { readonly record: RequiredSchema }
  ),
): CollectionDefinition {
  if (!isNsid(nsid)) return invalidDefinition("Invalid collection NSID.");

  if ("record" in options) requireField(options.record, "record");

  let record: RequiredSchema;

  if ("record" in options)
    record = extensions
      .check(
        Schema.makeFilter((value) => value["$type"] === nsid, {
          description: "a record with the collection NSID as $type",
        }),
      )
      .pipe(Schema.decodeTo(options.record));
  else if ("tagged" in options) {
    requireField(options.tagged, "record");

    const { $type } = options.tagged.schema.fields;

    if ($type.literal !== nsid)
      return invalidDefinition("Expected the collection NSID as $type.");

    record = options.tagged;
  } else record = typedObject(nsid, options.fields);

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

const isBytes = (
  value: Schema.JsonObject,
): value is { readonly $bytes: string } =>
  Rec.keys<string, Schema.Json>(value).length === 1 &&
  Rec.has<string, Schema.Json>(value, "$bytes") &&
  isStandardBase64(value["$bytes"]);

const isLinkWrapper = (
  value: Schema.JsonObject,
): value is { readonly $link: string } =>
  Rec.keys<string, Schema.Json>(value).length === 1 &&
  Rec.has<string, Schema.Json>(value, "$link") &&
  typeof value["$link"] === "string";

const isLink = (value: Schema.JsonObject): value is { readonly $link: Cid } =>
  isLinkWrapper(value) && isCid(value.$link);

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
    matchContentType("*/*", value["mimeType"]) &&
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
 * import { Lexicon } from "effect-atproto";
 *
 * const accepts = Schema.is(Lexicon.blob({ accept: ["image/*"], maxSize: ByteSize.megabytes(2) }));
 * ```
 */
export function blob(options: BlobOptions = {}) {
  const accepts = blobLimits(options);

  return Schema.Json.pipe(
    Schema.refine(
      (value): value is BlobRef =>
        isMap(value) && isBlob(value) && accepts(value),
      { expected: "a blob reference matching the Lexicon" },
    ),
  );
}

/**
 * Restrict accepted MIME types and set an inclusive byte limit for
 * {@link blob} or {@link nativeBlob}.
 */
export interface BlobOptions {
  readonly accept?: ReadonlyArray<string>;
  readonly maxSize?: ByteSize.Input;
}

function blobLimits({ accept, maxSize }: BlobOptions) {
  const limit =
    maxSize === undefined
      ? undefined
      : ByteSize.fromInput(maxSize).pipe(
          Option.getOrElse(() => invalidDefinition("Invalid blob byte limit.")),
        );

  return (value: Pick<BlobRef, "size" | "mimeType">) =>
    (limit === undefined ||
      ByteSize.isLessThanOrEqualTo(ByteSize.bytes(value.size), limit)) &&
    (accept === undefined ||
      Arr.some(accept, (type) => matchContentType(type, value.mimeType)));
}

const maxDepth = 256;
const validKey = (key: string) => key.length > 0 && isText(key);

function isLexiconValue(node: Schema.Json, depth = 0): boolean {
  if (Predicate.isNumber(node)) return isInt(node);

  if (Predicate.isString(node)) return isText(node);

  if (!isMap(node) && !isList(node)) return true;

  if (depth >= maxDepth) return false;

  if (isList(node))
    return Arr.every(node, (item) => isLexiconValue(item, depth + 1));

  if (Rec.has<string, Schema.Json>(node, "$bytes")) return isBytes(node);

  if (Rec.has<string, Schema.Json>(node, "$link")) return isLink(node);

  if (node["$type"] === "blob") return isBlob(node);

  return (
    isOrdinaryMap(node) &&
    Arr.every(Rec.values(node), (item) => isLexiconValue(item, depth + 1))
  );
}

/**
 * Validate an AT Protocol JSON value, including nested lists, links, bytes
 * and blobs. Numbers must be safe JavaScript integers. Decoding keeps the
 * wire representation intact. To bound recursive parsing, the SDK accepts
 * up to 256 nested containers. Keys must be nonempty Unicode strings.
 *
 * **Details**
 *
 * A `$bytes` or `$link` object has exactly one field. Bytes use standard
 * base64 with optional padding. A link contains a {@link Syntax.Cid}
 * string. A blob has `$type` set to `"blob"`, a raw CID link in `ref`,
 * a concrete `mimeType` and a nonnegative integer `size`. Legacy blob
 * references without `$type` are ordinary maps when read as JSON values.
 *
 * **Example** (Check a blob reference before sending it)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "effect-atproto";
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
  Schema.makeFilter((value) => isLexiconValue(value), {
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
 * import { Lexicon } from "effect-atproto";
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

const isJson = Schema.is(Schema.Json);

const isJsonMap = (value: unknown): value is Schema.JsonObject =>
  isJson(value) && isMap(value);

/**
 * Decode a JSON `$bytes` wrapper to a Uint8Array. Accept standard base64
 * with or without padding and emit padded base64 on encode.
 */
export const NativeBytes: Schema.Codec<
  Uint8Array,
  { readonly $bytes: string }
> = Schema.declare<{ readonly $bytes: string }>(
  (value) =>
    Predicate.hasProperty(value, "$bytes") &&
    isJsonMap(value) &&
    isBytes(value),
  { expected: "a Lexicon byte string" },
).pipe(
  Schema.decodeTo(Schema.Uint8ArrayFromBase64, {
    decode: SchemaGetter.transform(({ $bytes }) =>
      Text.padEnd($bytes, Math.ceil($bytes.length / 4) * 4, "="),
    ),
    encode: SchemaGetter.transform(($bytes) => ({ $bytes })),
  }),
);

/**
 * A Uint8Array decoded by {@link NativeBytes}.
 */
export type NativeBytes = typeof NativeBytes.Type;

const linkWrapper = Schema.declare<{ readonly $link: string }>(
  (value) =>
    Predicate.hasProperty(value, "$link") &&
    isJsonMap(value) &&
    isLinkWrapper(value),
  { expected: "a Lexicon CID link" },
);

/**
 * Validate a JSON CID link. The decoded `$link` retains the {@link Syntax.Cid}
 * brand and the wire wrapper accepts a plain string.
 */
export const JsonLink = linkWrapper.pipe(
  Schema.refine(
    (value): value is { readonly $link: Cid } => isCid(value.$link),
    { expected: "a Lexicon CID link" },
  ),
);

/**
 * A validated JSON link checked by {@link JsonLink}.
 */
export type JsonLink = typeof JsonLink.Type;

/**
 * Decode a JSON `$link` wrapper to a {@link LexCbor.CidLink}. String
 * fields with Lexicon format `cid` continue to use {@link Syntax.Cid}.
 */
export const NativeLink: Schema.Codec<CidLink, typeof JsonLink.Encoded> =
  linkWrapper.pipe(
    Schema.decodeTo(CidLinkFromString, {
      decode: SchemaGetter.transform(({ $link }) => $link),
      encode: SchemaGetter.transform(($link) => ({ $link })),
    }),
  );

/**
 * A CID link decoded by {@link NativeLink}.
 */
export type NativeLink = typeof NativeLink.Type;

/**
 * A blob decoded by {@link nativeBlob}. Compare `ref` with another native
 * link using `ref.equals(other)`.
 */
export type NativeBlobRef = Omit<BlobRef, "ref"> & { readonly ref: CidLink };

/**
 * Decode a {@link BlobRef} with a native raw CID in `ref`. The MIME and
 * size limits apply to both JSON input and decoded values.
 */
export function nativeBlob(
  options: BlobOptions = {},
): Schema.Codec<
  NativeBlobRef,
  Omit<BlobRef, "ref"> & { readonly ref: typeof JsonLink.Encoded }
> {
  const accepts = blobLimits(options);

  const fields = Schema.Struct({
    $type: Schema.Literal("blob"),
    ref: NativeLink,
    mimeType: Schema.NonEmptyString,
    size: Schema.Natural,
  });

  const matches = Schema.is(fields);

  return Schema.declare<
    Omit<BlobRef, "ref"> & { readonly ref: typeof JsonLink.Encoded }
  >(
    (value) =>
      Predicate.hasProperty(value, "$type") &&
      isJsonMap(value) &&
      isBlob(value),
  ).pipe(
    Schema.decodeTo(fields),
    Schema.decodeTo(
      Schema.declare<NativeBlobRef>(
        (value): value is NativeBlobRef =>
          isDataMap(value) &&
          matches(value) &&
          value.ref.code === 0x55 &&
          matchContentType("*/*", value.mimeType) &&
          accepts(value) &&
          Rec.keys(value).length === 4,
        { expected: "a raw blob matching the Lexicon" },
      ),
    ),
  );
}

type Value = Scalar | Uint8Array | CidLink | NativeArray | NativeObject;

/**
 * A decoded {@link NativeValue}. Bytes and links use the same representations
 * as {@link LexCbor.from}, including inside lists and extension fields.
 */
export type NativeValue = typeof NativeValue.Type;

/**
 * A list of decoded {@link NativeValue} entries. The named interface
 * preserves recursive element types in downstream declarations.
 */
export interface NativeArray extends ReadonlyArray<NativeValue> {
  readonly [index: number]: NativeValue;
}

/**
 * An open map checked by {@link NativeObject} with decoded {@link NativeValue} fields.
 */
export interface NativeObject {
  readonly [key: string]: NativeValue;
}

const ordinaryMap = Schema.makeFilter(
  (value) =>
    isDataMap(value) &&
    Arr.every(Rec.keys(value), validKey) &&
    !Predicate.hasProperty(value, "$bytes") &&
    !Predicate.hasProperty(value, "$link") &&
    (!Predicate.hasProperty(value, "$type") ||
      (isTypedValue(value.$type) && validTag(value.$type))),
  { description: "an ordinary Lexicon map" },
);

const scalar = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Int,
  Schema.String.check(Schema.makeFilter(isText)),
]);

type Scalar = typeof scalar.Type;

const isScalar = Schema.is(scalar);

const nativeFile = nativeBlob();
const isNativeFile = Schema.is(nativeFile);
const isOrdinaryMap = Schema.is(Schema.Unknown.check(ordinaryMap));

// Check container identity before Record traverses its enumerable properties.
// Otherwise a typed array could pass as a map of numeric keys.
function isNative(value: unknown, parents: Set<object>): value is NativeValue {
  if (isScalar(value) || Predicate.isUint8Array(value) || isNativeLink(value))
    return true;

  if (
    !Predicate.isObjectOrArray(value) ||
    parents.has(value) ||
    parents.size >= maxDepth
  )
    return false;

  parents.add(value);

  const valid = Arr.isArray(value)
    ? validList(value, parents)
    : (value["$type"] === "blob" && isNativeFile(value)) ||
      (isOrdinaryMap(value) &&
        Arr.every(Rec.values(value), (item) => isNative(item, parents)));

  parents.delete(value);

  return valid;
}

function validList(items: ReadonlyArray<unknown>, parents: Set<object>) {
  // Iteration visits holes as undefined, unlike Array.every.
  for (const item of items) if (!isNative(item, parents)) return false;

  return true;
}

const nested: Schema.Codec<NativeValue, Schema.Json> = Schema.suspend(() =>
  Schema.Union([
    scalar,
    NativeBytes,
    NativeLink,
    nativeFile,
    Schema.Array(nested),
    map,
  ]),
);

const map = Schema.Record(Schema.String, nested).check(ordinaryMap);

/**
 * Convert a validated {@link JsonValue} recursively, including bytes,
 * CID links and blob references. Encode to restore JSON wire objects.
 *
 * **Example** (Read binary data in an extension field)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "effect-atproto";
 *
 * const data = Schema.decodeSync(Lexicon.NativeObject)({
 *   signature: { $bytes: "AP8=" },
 * });
 * const wire = Schema.encodeSync(Lexicon.NativeObject)(data);
 * ```
 */
export const NativeValue: Schema.Codec<Value, Schema.Json> = JsonValue.pipe(
  Schema.decodeTo(nested),
  Schema.decodeTo(
    Schema.declare<NativeValue>((value): value is NativeValue =>
      isNative(value, new Set()),
    ),
  ),
);

/**
 * Decode a Lexicon `unknown` field. The root must be an ordinary map.
 * Its fields can contain any {@link NativeValue}.
 */
export const NativeObject: Schema.Codec<NativeObject, Schema.JsonObject> =
  Schema.declare<Schema.JsonObject>(Schema.is(JsonObject)).pipe(
    Schema.decodeTo(map),
    Schema.decodeTo(
      Schema.declare<NativeObject>(
        (value): value is NativeObject =>
          isOrdinaryMap(value) && isNative(value, new Set()),
      ),
    ),
  );

/**
 * Build a {@link typedObject} whose undeclared fields use {@link NativeValue}.
 * Supply codecs such as {@link NativeBytes} for the declared fields.
 * Use `openUnion([member], { fallback: NativeValue })` to apply the same
 * policy to future variants.
 */
export function nativeTypedObject<
  const Tag extends string,
  const Fields extends Schema.Struct.Fields,
>(tag: Tag, fields: Fields & Compatible<Fields, typeof NativeValue>) {
  if (!validTag(tag) || "$type" in fields)
    return invalidDefinition("Expected one canonical Lexicon $type.");

  const tagged: Fields & { readonly $type: Schema.Literal<Tag> } = {
    ...fields,
    $type: Schema.Literal(tag),
  };

  return makeObject(tagged, NativeValue);
}

type Rest = typeof JsonValue | typeof NativeValue;

type ObjectSchema<
  Fields extends Schema.Struct.Fields,
  R extends Rest,
> = Schema.StructWithRest<
  Schema.Struct<Fields>,
  readonly [Schema.$Record<Schema.String, R>]
>;

/**
 * A schema returned by {@link object}. Access declared codecs through
 * `schema.fields`. Additional keys use the supplied value codec.
 */
export interface ObjectCodec<
  Fields extends Schema.Struct.Fields,
  R extends Rest,
> extends Schema.Bottom<
  ObjectSchema<Fields, R>["Type"],
  ObjectSchema<Fields, R>["Encoded"],
  ObjectSchema<Fields, R>["DecodingServices"],
  ObjectSchema<Fields, R>["EncodingServices"],
  SchemaAST.Declaration,
  ObjectCodec<Fields, R>
> {
  readonly schema: Schema.Struct<Fields>;
}

type Compatible<
  Fields extends Schema.Struct.Fields,
  R extends Rest,
> = RequireValid<
  Schema.StructWithRest.ValidateRecords<
    Schema.Struct<Fields>,
    readonly [Schema.$Record<Schema.String, R>]
  >
>;

type RequireValid<Check> = Check extends true ? unknown : Check;

const nesting = Symbol("Lexicon object depth");

/**
 * Build an open Lexicon object. Declared fields run their own codecs once.
 * Use {@link JsonValue} or {@link NativeValue} for the remaining keys.
 * A string index signature also covers declared keys. Pair native fields
 * such as {@link NativeBytes} with {@link NativeValue}.
 */
export function object<
  const Fields extends Schema.Struct.Fields,
  R extends Rest,
>(fields: Fields, rest: R & Compatible<Fields, R>): ObjectCodec<Fields, R> {
  return makeObject(fields, rest);
}

function makeObject<const Fields extends Schema.Struct.Fields, R extends Rest>(
  fields: Fields,
  rest: R,
): ObjectCodec<Fields, R> {
  const schema = Schema.Struct(fields);

  const declared = new Map(
    Arr.map(
      schema.ast.propertySignatures,
      ({ name, type }) => [name, type] as const,
    ),
  );

  const tag = declared.get("$type");

  // The declaration hides the discriminator from Schema.Union. Reject a
  // mismatched branch before a shared recursive field can enter it again.
  const requiredTag =
    tag &&
    SchemaAST.isLiteral(tag) &&
    !SchemaAST.isOptional(tag) &&
    tag.encoding === undefined
      ? tag
      : undefined;

  const extra = Schema.String.check(
    Schema.makeFilter((key) => !declared.has(key)),
  );

  const modelSchema = Schema.StructWithRest(schema, [
    Schema.Record(extra, rest),
  ]);

  const codec = Schema.declareConstructor<
    typeof modelSchema.Type,
    typeof modelSchema.Encoded
  >()(
    [modelSchema],
    ([model]) => {
      const parse = SchemaParser.decodeUnknownEffect(model);

      return (input, self, options) => {
        const depth =
          Predicate.hasProperty(options, nesting) &&
          Predicate.isNumber(options[nesting])
            ? options[nesting]
            : 0;

        if (depth >= maxDepth || !isOrdinaryMap(input))
          return Effect.fail(new SchemaIssue.InvalidType(self, input, options));

        if (requiredTag) {
          const actual = Predicate.hasProperty(input, "$type")
            ? input.$type
            : undefined;

          if (actual !== requiredTag.literal)
            return Effect.fail(
              new SchemaIssue.Pointer(
                ["$type"],
                new SchemaIssue.InvalidType(requiredTag, actual, options),
              ),
            );
        }

        const next = { ...options, [nesting]: depth + 1 };

        return parse(input, next);
      };
    },
    { expected: "a Lexicon object" },
  );

  return Schema.make<ObjectCodec<Fields, R>>(codec.ast, { schema });
}
