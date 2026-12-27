import { Effect, Predicate, Schema, Stream, String as Text } from "effect";
import type { OutgoingBytes, UploadBytes } from "../XrpcTypes.js";

// HTTP token and quoted-string syntax. An actual media type cannot contain a wildcard.
const concreteType =
  /^[ \t]*([!#$%&'+.^_`|~0-9A-Za-z-]+)\/([!#$%&'+.^_`|~0-9A-Za-z-]+)(?:[ \t]*;[ \t]*[!#$%&'*+.^_`|~0-9A-Za-z-]+=(?:[!#$%&'*+.^_`|~0-9A-Za-z-]+|"(?:[\t !#-[\]-~\x80-\xff]|\\[\t -~\x80-\xff])*"))*[ \t]*$/;

const typeWildcard = /^([!#$%&'+.^_`|~0-9A-Za-z-]+)\/\*$/;
const decimalLength = /^[0-9]+$/;

/** @internal */
export function isMediaPattern(pattern: string) {
  return (
    pattern === "*/*" ||
    typeWildcard.exec(pattern)?.[0] === pattern ||
    concreteType.exec(pattern)?.[0] === pattern
  );
}

/** @internal */
export function matchContentType(pattern: string, actual?: string) {
  if (actual === undefined) return false;
  const match = concreteType.exec(actual);

  if (!match || match[0] !== actual) return false;

  if (pattern === "*/*") return true;
  const wildcard = typeWildcard.exec(pattern);
  const type = Text.toLowerCase(match[1] ?? "");

  if (wildcard) return Text.toLowerCase(wildcard[1] ?? "") === type;
  const expected = concreteType.exec(pattern);

  return (
    Text.toLowerCase(expected?.[1] ?? "") === type &&
    Text.toLowerCase(expected?.[2] ?? "") === Text.toLowerCase(match[2] ?? "")
  );
}

/** @internal */
export function reportedContentLength(value?: string) {
  if (value === undefined || decimalLength.exec(value)?.[0] !== value)
    return undefined;
  const length = Number(value);

  return Number.isSafeInteger(length) ? length : undefined;
}

const decodeChunk = Schema.decodeUnknownEffect(Schema.Uint8Array);

const validateStream = Schema.decodeUnknownEffect(
  Schema.declare(Stream.isStream, { expected: "a byte stream" }),
);

const outgoingMetadata = Effect.fnUntraced(function* <R>(
  pattern: string,
  value: UploadBytes<R>,
) {
  const wildcard = pattern === "*/*" || typeWildcard.test(pattern);

  const metadata = Schema.Struct({
    contentLength: Schema.optional(Schema.Natural),
    contentType: wildcard
      ? Schema.String
      : Schema.optionalKey(Schema.Undefined),
  }).check(
    Schema.makeFilter(
      ({ contentType }) => matchContentType(pattern, contentType ?? pattern),
      {
        message: `Expected a concrete media type matching ${pattern}.`,
      },
    ),
  );

  const { contentType, contentLength } =
    yield* Schema.decodeUnknownEffect(metadata)(value);

  return {
    contentType: contentType ?? pattern,
    contentLength,
  };
});

const checkedStream = Effect.fnUntraced(function* <R>(
  body: Stream.Stream<Uint8Array, unknown, R>,
) {
  yield* Effect.asVoid(validateStream(body));

  return Stream.mapEffect(body, (chunk) => decodeChunk(chunk));
});

/** @internal */
export const outgoingBytes = Effect.fnUntraced(function* <R>(
  pattern: string,
  value: OutgoingBytes<R>,
) {
  const metadata = yield* outgoingMetadata(pattern, value);

  return { ...metadata, body: yield* checkedStream(value.body) };
});

/** @internal */
export const uploadBytes = Effect.fnUntraced(function* <R>(
  pattern: string,
  value: UploadBytes<R>,
) {
  const metadata = yield* outgoingMetadata(pattern, value);
  const body = value.body;

  return {
    ...metadata,
    body: Predicate.isUint8Array(body) ? body : yield* checkedStream(body),
  };
});
