/**
 * Check Lexicon string formats with Effect Schema. Decoding
 * preserves the original string. The checks run locally, so a valid handle
 * or record URI can still point to an account or record that does not exist.
 *
 * ## Quickstart
 *
 * A record lookup takes a repository identifier, a collection name, and a
 * record key. {@link AtIdentifier} accepts either a handle or a DID.
 *
 * **Example** (Decode the parameters for a profile lookup)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const lookup = Schema.Struct({
 *   repo: Syntax.AtIdentifier,
 *   collection: Syntax.Nsid,
 *   rkey: Syntax.RecordKey,
 * });
 *
 * const params = Schema.decodeUnknownSync(lookup)({
 *   repo: "bsky.app",
 *   collection: "app.bsky.actor.profile",
 *   rkey: "self",
 * });
 * ```
 */

import { validEscapes } from "./internal/atUri.js";
import { isCidString } from "./internal/cid.js";
import {
  DateTime,
  Number as Num,
  Option,
  Schema,
  String as Text,
} from "effect";

/**
 * Validates an ASCII handle without a leading `@`. The handle has at least
 * two dot-separated labels and at most 253 characters. Each label has up
 * to 63 characters. The last label starts with a letter.
 *
 * **Gotchas**
 *
 * Decoding preserves case. {@link Identity.Resolver} checks reserved domains
 * and verifies that the DID document claims the handle.
 *
 * **Example** (Decode a handle as entered)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const handle = Schema.decodeUnknownSync(Syntax.Handle)("Alice.example.com");
 * console.log(handle); // Alice.example.com
 * ```
 */
export const Handle = Schema.TemplateLiteral([
  Schema.String,
  ".",
  Schema.String,
]).check(
  Schema.isMaxLength(253),
  Schema.isPattern(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i,
  ),
);

/**
 * A handle string that passed {@link Handle}, with its original casing.
 */
export type Handle = typeof Handle.Type;

/**
 * Validates a decentralized identifier (DID) of up to 2,048 characters.
 * The `did:` prefix and method use lowercase letters. The method-specific
 * identifier is case-sensitive.
 *
 * **Details**
 *
 * The schema accepts any syntactically valid method. {@link Identity.Resolver}
 * checks whether it supports that method when it fetches the DID document.
 *
 * **Example** (Decode a web DID)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const did = Schema.decodeUnknownSync(Syntax.Did)("did:web:alice.example.com");
 * ```
 */
export const Did = Schema.TemplateLiteral([
  "did:",
  Schema.String,
  ":",
  Schema.String,
]).check(
  Schema.isMaxLength(2048),
  Schema.isPattern(/^did:[a-z]+:[a-zA-Z0-9._:%-]*[a-zA-Z0-9._-]$/),
);

/**
 * A DID string accepted by {@link Did}, including the method prefix.
 */
export type Did = typeof Did.Type;

/**
 * Validates a record key of 1 to 512 ASCII characters. Keys can contain
 * letters, digits, and the characters `.`, `_`, `:`, `~`, and `-`. The keys
 * `.` and `..` are reserved.
 *
 * **Details**
 *
 * {@link Lexicon.collection} applies the collection's key rule after this
 * check. A collection can require a {@link Tid} or a literal such as
 * `self`.
 *
 * **Example** (Check a key before adding it to a record path)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const key = Schema.decodeUnknownSync(Syntax.RecordKey)("self");
 * const path = `app.bsky.actor.profile/${key}`;
 * ```
 */
export const RecordKey = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9._:~-]{1,512}$/),
  Schema.makeFilter((key) => key !== "." && key !== "..", {
    description: "a repository key other than . or ..",
  }),
);

/**
 * A {@link RecordKey} string that identifies a record within a collection.
 */
export type RecordKey = typeof RecordKey.Type;

/**
 * Check that a TID has 13 characters in the sortable base32 alphabet
 * and a valid first digit. Decoding preserves the string. Use
 * {@link Tid.PartsFromString} to check the reserved bit and read the timestamp.
 *
 * **Example** (Use a timestamp identifier as a key rule)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "@effect-atproto/core";
 *
 * const notes = Lexicon.collection("com.example.note", {
 *   key: "tid",
 *   fields: { text: Schema.String },
 * });
 * console.log(Schema.is(notes.key)("3jzfcijpj2z2a")); // true
 * console.log(Schema.is(notes.key)("self")); // false
 * ```
 */
export const Tid = Schema.String.check(
  Schema.isPattern(/^[2-7a-j][2-7a-z]{12}$/),
).pipe(Schema.brand("~effect-atproto/core/Syntax/Tid"));

/**
 * A decoded {@link Tid} string suitable for use as a record key or revision.
 */
export type Tid = typeof Tid.Type;

/**
 * Validates a namespaced identifier (NSID) for a Lexicon. The authority
 * has at least two labels and at most 253 characters. Its first label
 * starts with a letter. Each label can contain up to 63 characters.
 *
 * The final name starts with a letter and contains up to 63 ASCII letters
 * and digits. Decoding preserves case.
 *
 * **Example** (Validate an XRPC method name)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const method = Schema.decodeUnknownSync(Syntax.Nsid)(
 *   "com.atproto.repo.getRecord",
 * );
 * ```
 */
export const Nsid = Schema.String.check(
  Schema.isPattern(
    /^(?=.{1,253}\.[A-Za-z][A-Za-z0-9]{0,62}$)[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+\.[A-Za-z][A-Za-z0-9]{0,62}$/,
  ),
);

/**
 * A Lexicon identifier accepted by {@link Nsid}, including its authority
 * and final name.
 */
export type Nsid = typeof Nsid.Type;

/**
 * Accepts a {@link Did} or a {@link Handle} as an account identifier.
 * For a repository lookup, either form can supply the `repo` parameter.
 *
 * **Example** (Accept both forms of the repository parameter)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const decodeRepo = Schema.decodeUnknownSync(Syntax.AtIdentifier);
 * const byHandle = decodeRepo("alice.example.com");
 * const byDid = decodeRepo("did:web:alice.example.com");
 * ```
 */
export const AtIdentifier = Schema.Union([Did, Handle]);

/**
 * An account identifier decoded by {@link AtIdentifier}. The string retains
 * the caller's choice of handle or DID.
 */
export type AtIdentifier = typeof AtIdentifier.Type;

const isRecordPath = Schema.is(Schema.Tuple([Nsid, RecordKey]));
const uriAuthority = AtIdentifier.check(validEscapes);

const isAtPath = Schema.is(
  Schema.Union([
    Schema.Tuple([uriAuthority]),
    Schema.Tuple([uriAuthority, Nsid]),
    Schema.Tuple([uriAuthority, Nsid, RecordKey]),
  ]),
);

const atUriText = Schema.String.check(Schema.isMaxLength(8192));

function parseAtPath(value: string) {
  if (!Text.startsWith(value, "at://")) return Option.none();
  const path = Text.split(Text.slice(value, "at://".length), "/");

  return isAtPath(path) ? Option.some(path) : Option.none();
}

/**
 * Validates a public AT URI of up to 8,192 characters. The `at://` prefix
 * precedes an {@link AtIdentifier}. A collection URI adds an {@link Nsid}.
 * A record URI adds a {@link RecordKey} after the collection.
 *
 * **Gotchas**
 *
 * The Lexicon form rejects trailing slashes, query strings, and fragments.
 * Decoding preserves spelling. When constructing a URI, use lowercase
 * handles and collection authorities and uppercase hexadecimal escapes.
 *
 * **Example** (Decode a profile record URI)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const uri = Schema.decodeUnknownSync(Syntax.AtUri)(
 *   "at://bsky.app/app.bsky.actor.profile/self",
 * );
 * ```
 */
export const AtUri = atUriText.check(
  Schema.makeFilter((value) => Option.isSome(parseAtPath(value)), {
    description: "a public-repository AT URI",
  }),
);

/**
 * An {@link AtUri} string addressing a repository, collection, or record.
 */
export type AtUri = typeof AtUri.Type;

/**
 * Validate the exact collection and record key of a repository path.
 * Use {@link AtUri.record} to turn the path into a complete address.
 */
export const RecordPath = Schema.String.check(
  Schema.makeFilter((path) => isRecordPath(Text.split(path, "/")), {
    description: "a collection NSID and a record key separated by one slash",
  }),
);

/**
 * A `collection/rkey` path validated by {@link RecordPath}.
 */
export type RecordPath = typeof RecordPath.Type;

/**
 * Validates a lowercase base32 content identifier (CID) in DASL format.
 * The CID must use CIDv1, the raw or DAG-CBOR codec, and a 32-byte SHA-256
 * digest. {@link LexCbor.CidLinkFromString} converts this text to a CID link.
 *
 * **Example** (Decode a record CID from JSON)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const cid = Schema.decodeUnknownSync(Syntax.Cid)(
 *   "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu",
 * );
 * ```
 */
export const Cid = Schema.String.check(
  Schema.makeFilter(isCidString, { description: "a base32 DASL CID string" }),
).pipe(Schema.brand("~effect-atproto/core/Syntax/Cid"));

/**
 * A {@link Cid} string suitable for a JSON field or a query parameter.
 */
export type Cid = typeof Cid.Type;

const validCalendarDate = (value: string) => {
  const localDay = Text.slice(value, 0, 10);
  const date = DateTime.make(`${localDay}T00:00:00Z`);

  return Option.exists(date, (day) =>
    Text.startsWith(DateTime.formatIso(day), localDay),
  );
};

/**
 * Validates a Lexicon timestamp with a calendar date, time to the second,
 * and either `Z` or a numeric UTC offset. Fractional seconds are optional.
 * The decoder preserves the offset and all fractional digits.
 *
 * **Gotchas**
 *
 * The schema rejects invalid calendar dates and the unknown offset `-00:00`.
 * The UTC year must be between 0000 and 9999, inclusive.
 *
 * **Example** (Preserve a timestamp when re-encoding a record)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "@effect-atproto/core";
 *
 * const wire = "2024-02-29T23:59:59.9876543210-07:00";
 * const createdAt = Schema.decodeUnknownSync(Syntax.Datetime)(wire);
 * const encoded = Schema.encodeSync(Syntax.Datetime)(createdAt);
 * console.log(encoded === wire); // true
 * ```
 */
export const Datetime = Schema.String.check(
  Schema.isPattern(
    /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]+)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/,
  ),
  Schema.makeFilter(
    (value) => {
      if (Text.endsWith(value, "-00:00") || !validCalendarDate(value))
        return false;

      return Option.exists(DateTime.make(value), (date) => {
        const { year } = DateTime.toPartsUtc(date);

        return Num.between(year, { minimum: 0, maximum: 9999 });
      });
    },
    { description: "a valid calendar datetime and UTC offset" },
  ),
);

/**
 * A timestamp string decoded by {@link Datetime} in its original wire format.
 */
export type Datetime = typeof Datetime.Type;

/**
 * Validates a Lexicon URI with a scheme and up to 8,192 ASCII bytes.
 * Preserves percent escapes and accepts non-web schemes such as `did:` and
 * `ipfs:`. Use {@link AtUri} for a repository address.
 */
export const Uri = Schema.String.check(
  Schema.isMaxLength(8192),
  Schema.isPattern(
    /^[A-Za-z][A-Za-z0-9+.-]*:(?!\/\/$)(?!.*#.*#)(?:[A-Za-z0-9._~:/?#@!$&'()*+,;=[\]-]|%[A-Fa-f0-9]{2})+$/,
  ),
);

/**
 * A URI string decoded by {@link Uri} in its original spelling.
 */
export type Uri = typeof Uri.Type;

// RFC 5646 §2.1. The remaining grandfathered tags fit the regular grammar.
const irregular =
  /^(?:en-GB-oed|i-(?:ami|bnn|default|enochian|hak|klingon|lux|mingo|navajo|pwn|tao|tay|tsu)|sgn-(?:BE-FR|BE-NL|CH-DE))$/i;

const privateUse = /^x(?:-[a-z0-9]{1,8})+$/i;

// Capture variants and extensions separately for the RFC 5646 §4.1 uniqueness checks.
const languageTag =
  /^[a-z]{2,3}(?:-[A-Za-z]{3}){0,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|[0-9]{3}))?((?:-(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*)((?:-[0-9A-WY-Za-wy-z](?:-[A-Za-z0-9]{2,8})+)*)(?:-[xX](?:-[A-Za-z0-9]{1,8})+)?$/;

function uniqueSubtags(value: string, pattern: RegExp) {
  if (!value) return true;
  const seen = new Set<string>();

  for (const [tag] of Text.matchAll(Text.toLowerCase(value), pattern)) {
    if (seen.has(tag)) return false;
    seen.add(tag);
  }

  return true;
}

function isLanguage(value: string) {
  if (privateUse.test(value) || irregular.test(value)) return true;
  const match = languageTag.exec(value);

  if (!match) return false;
  const [, variants = "", extensions = ""] = match;

  return (
    uniqueSubtags(variants, /-[a-z0-9]+/g) &&
    uniqueSubtags(extensions, /-[a-z0-9](?=-)/g)
  );
}

/**
 * Validates a language tag such as `pt-BR` or `zh-Hant`. Use a lowercase
 * two- or three-letter primary subtag, a private-use tag or a grandfathered
 * tag. Repeated variants or extension singletons fail validation.
 */
export const Language = Schema.String.check(
  Schema.makeFilter(isLanguage, { description: "a Lexicon language tag" }),
);

/**
 * A language tag decoded by {@link Language} without changing its case.
 */
export type Language = typeof Language.Type;
