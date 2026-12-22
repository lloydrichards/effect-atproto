/**
 * Validate the JSON wire representation of AT Protocol data. Use
 * {@link JsonObject} for Lexicon `unknown` and {@link JsonValue} for open fields.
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
 * Validate any JSON wire value in the AT Protocol data model. Numbers must be
 * safe JavaScript integers. This schema preserves object fields and the wire
 * representation of links, bytes and blobs.
 */
export const JsonValue = Schema.Json.check(
  Schema.makeFilter(isLexiconValue, {
    description: "an AT Protocol JSON value",
  }),
);

/**
 * The wire value checked by {@link JsonValue}.
 */
export type JsonValue = typeof JsonValue.Type;

/**
 * Validate a Lexicon `unknown` field. The root must be an ordinary open JSON
 * object. Nested values may contain compound links, bytes and blobs.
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
 * The open wire map checked by {@link JsonObject}.
 */
export type JsonObject = typeof JsonObject.Type;
