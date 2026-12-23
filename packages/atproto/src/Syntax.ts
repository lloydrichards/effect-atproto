/**
 * Validates the wire representation of common AT Protocol Lexicon formats.
 */
import { isCidString } from "./internal/cid.js";
import {
  DateTime,
  Number as Num,
  Option,
  Schema,
  String as Text,
} from "effect";

/**
 * AT Protocol handle syntax. Accepts ASCII case variants and retains the input
 * spelling. Reserved domains are checked during resolution.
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
 * A syntactically valid {@link Handle}.
 */
export type Handle = typeof Handle.Type;

/**
 * Case-sensitive DID syntax for AT Protocol. Use `Identity.Resolver` to check
 * method support and resolve an identifier to a document.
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
 * A syntactically valid {@link Did}.
 */
export type Did = typeof Did.Type;

/**
 * Validates a general repository key. A collection can require a narrower
 * format, such as a TID or the literal `self`.
 */
export const RecordKey = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z0-9._:~-]{1,512}$/),
  Schema.makeFilter((key) => key !== "." && key !== "..", {
    description: "a repository key other than . or ..",
  }),
);

/**
 * A decoded {@link RecordKey} within a repository collection.
 */
export type RecordKey = typeof RecordKey.Type;

/**
 * Validates a namespaced Lexicon identifier and preserves its casing.
 */
export const Nsid = Schema.String.check(
  Schema.isPattern(
    /^(?=.{1,253}\.[A-Za-z][A-Za-z0-9]{0,62}$)[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+\.[A-Za-z][A-Za-z0-9]{0,62}$/,
  ),
);

/**
 * A decoded {@link Nsid} identifying a Lexicon.
 */
export type Nsid = typeof Nsid.Type;

/**
 * Validate an account identifier in DID or handle syntax, preserving its
 * original spelling. Resolution checks method support and handle ownership.
 */
export const AtIdentifier = Schema.Union([Did, Handle]);

/**
 * An account identifier accepted by {@link AtIdentifier}.
 */
export type AtIdentifier = typeof AtIdentifier.Type;

const isAtPath = Schema.is(
  Schema.Union([
    Schema.Tuple([AtIdentifier]),
    Schema.Tuple([AtIdentifier, Nsid]),
    Schema.Tuple([AtIdentifier, Nsid, RecordKey]),
  ]),
);

/**
 * Validate a public-repository `at://` URI used in Lexicons and preserve its
 * spelling. The URI may address the repository, a collection, or a record.
 * When constructing a URI, use lowercase handles and collection authorities
 * and uppercase hexadecimal escapes. The Lexicon form excludes query and fragment.
 */
export const AtUri = Schema.String.check(
  Schema.isMaxLength(8192),
  Schema.makeFilter(
    (value) => {
      if (!Text.startsWith(value, "at://")) return false;

      const path = Text.split(Text.slice(value, "at://".length), "/");

      return isAtPath(path) && !/%(?![0-9A-Fa-f]{2})/.test(path[0]);
    },
    { description: "a public-repository AT URI" },
  ),
);

/**
 * An AT URI in the public-repository form accepted by {@link AtUri}.
 */
export type AtUri = typeof AtUri.Type;

/**
 * Validates a DASL CID in the lowercase base32 wire representation.
 */
export const Cid = Schema.String.check(
  Schema.makeFilter(isCidString, { description: "a base32 DASL CID string" }),
);

/**
 * A decoded {@link Cid} string as carried in JSON or URL parameters.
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
 * Validates a timezone-bearing Lexicon datetime and preserves its precision,
 * timezone offset, and spelling when re-encoding signed data.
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
 * A decoded {@link Datetime} with its original wire representation.
 */
export type Datetime = typeof Datetime.Type;
