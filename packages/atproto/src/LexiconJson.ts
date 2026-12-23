/**
 * Validate the JSON wire representation of AT Protocol data. Use
 * {@link JsonObject} for Lexicon `unknown` fields and {@link JsonValue}
 * when the root can also be a list, a scalar or a compound value.
 *
 * ## Quickstart
 *
 * **Example** (Validate a record with an open metadata field)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { LexiconJson } from "effect-atproto";
 *
 * const Note = Schema.Struct({
 *   text: Schema.String,
 *   metadata: LexiconJson.JsonObject,
 * });
 * const note = Schema.decodeUnknownSync(Note)({
 *   text: "Meeting notes",
 *   metadata: { revision: 3, labels: ["draft"], data: { $bytes: "AP8=" } },
 * });
 * console.log(note.metadata["revision"]); // 3
 * ```
 */

import { isRawCidString } from "./internal/cid.js";
import {
  Array as Arr,
  Predicate,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
import { Cid } from "./Syntax.js";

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

const isLink = (
  value: Schema.JsonObject,
): value is { readonly $link: string } =>
  Rec.keys<string, Schema.Json>(value).length === 1 &&
  Rec.has<string, Schema.Json>(value, "$link") &&
  isCid(value["$link"]);

const isBlob = (value: Schema.JsonObject) => {
  const ref = value["ref"];

  return (
    Rec.keys<string, Schema.Json>(value).length === 4 &&
    isTypedValue(value["mimeType"]) &&
    isNatural(value["size"]) &&
    ref !== undefined &&
    isMap(ref) &&
    isLink(ref) &&
    isRawCidString(ref.$link)
  );
};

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
 * import { LexiconJson } from "effect-atproto";
 *
 * const blob = Schema.decodeUnknownSync(LexiconJson.JsonValue)({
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
 * import { LexiconJson } from "effect-atproto";
 *
 * const accepts = Schema.is(LexiconJson.JsonObject);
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
