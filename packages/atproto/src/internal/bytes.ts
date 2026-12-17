import { Predicate, Schema, Stream, String as Text } from "effect";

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
export function matchContentType(pattern: string, actual: string | undefined) {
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
export function reportedContentLength(value: string | undefined) {
  if (value === undefined || decimalLength.exec(value)?.[0] !== value)
    return undefined;
  const length = Number(value);

  return Number.isSafeInteger(length) ? length : undefined;
}

const decodeChunk = Schema.decodeUnknownEffect(Schema.Uint8Array);

/** @internal */
export function outgoingBytes(pattern: string, value: unknown) {
  if (!Predicate.hasProperty(value, "body") || !Stream.isStream(value.body))
    return undefined;
  const body = value.body;

  const suppliedType = Predicate.hasProperty(value, "contentType")
    ? value.contentType
    : undefined;

  const wildcard = pattern === "*/*" || typeWildcard.test(pattern);

  if (!wildcard && suppliedType !== undefined) return undefined;
  const contentType = wildcard ? suppliedType : pattern;

  if (
    !Predicate.isString(contentType) ||
    !matchContentType(pattern, contentType)
  )
    return undefined;

  const contentLength = Predicate.hasProperty(value, "contentLength")
    ? value.contentLength
    : undefined;

  if (
    contentLength !== undefined &&
    (!Predicate.isNumber(contentLength) ||
      !Number.isSafeInteger(contentLength) ||
      contentLength < 0)
  )
    return undefined;

  return {
    body: body.pipe(Stream.mapEffect((chunk) => decodeChunk(chunk))),
    contentType,
    contentLength,
  };
}
