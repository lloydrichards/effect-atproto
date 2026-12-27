import {
  Data,
  Effect,
  Bytes,
  Option,
  Predicate,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
import type { CidLink, CidLinkInput } from "../LexCbor.js";

const raw = 0x55;
const cbor = 0x71;
const sha256 = 0x12;
const alphabet = "abcdefghijklmnopqrstuvwxyz234567";

// CIDv1, codec, SHA-256 and digest length each occupy one byte in DASL.
/** @internal */
export const cidLength = 36;

/** @internal */
export type CborCid = CidLink & { readonly code: typeof cbor };

function codec(bytes: Uint8Array) {
  const code = bytes[1];

  if (
    bytes.length === cidLength &&
    bytes[0] === 1 &&
    (code === raw || code === cbor) &&
    bytes[2] === sha256 &&
    bytes[3] === 32
  )
    return code;

  return undefined;
}

/** @internal */
export function cidString(cid: CidLinkInput) {
  let text = "b";
  let buffer = 0;
  let bits = 0;

  for (const byte of cid.bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      bits -= 5;
      text += alphabet[(buffer >>> bits) & 31];
    }
  }

  if (bits > 0) text += alphabet[(buffer << (5 - bits)) & 31];

  return text;
}

// 36 bytes occupy 58 base32 digits. The final two bits must be zero.
function parseBytes(value: string) {
  if (!/^b[a-z2-7]{57}[aeimquy4]$/.test(value)) return undefined;
  const bytes = new Uint8Array(cidLength);
  let buffer = 0;
  let bits = 0;
  let offset = 0;

  for (const digit of Text.slice(value, 1)) {
    const index = Text.indexOf(alphabet, digit);

    if (Option.isNone(index)) return undefined;

    buffer = (buffer << 5) | index.value;
    bits += 5;

    if (bits >= 8) {
      bits -= 8;
      bytes[offset++] = buffer >>> bits;
    }
  }

  return bytes;
}

/** @internal */
export const isCidString = (value: string) => {
  const bytes = parseBytes(value);

  return bytes !== undefined && codec(bytes) !== undefined;
};

/** @internal */
export const isRawCidString = (value: string) => {
  const bytes = parseBytes(value);

  return bytes !== undefined && codec(bytes) === raw;
};

class Link implements CidLink {
  readonly [Symbol.toStringTag] = "CID";
  readonly version = 1;
  readonly code: typeof raw | typeof cbor;
  readonly multihash;
  readonly bytes: Uint8Array;
  readonly "/": Uint8Array;

  constructor(bytes: Uint8Array, code: typeof raw | typeof cbor) {
    this.code = code;
    this.bytes = bytes;
    // IPLD link recognition uses this shared reference, even after structuredClone.
    this["/"] = bytes;
    this.multihash = {
      code: sha256,
      size: 32,
      bytes: bytes.subarray(2),
      digest: bytes.subarray(4),
    } as const;
  }

  equals(other: CidLinkInput) {
    return isCidData(other) && equivalent(this, other);
  }

  toJSON() {
    return { "/": this.toString() };
  }

  toString() {
    return cidString(this);
  }
}

/** @internal */
export function decodeCid(bytes: Uint8Array): Option.Option<CidLink> {
  const code = codec(bytes);

  return code === undefined
    ? Option.none()
    : Option.some(new Link(bytes, code));
}

/** @internal */
export function parseCid(value: string) {
  const bytes = parseBytes(value);

  return bytes ? decodeCid(bytes) : Option.none();
}

const fields = Schema.Struct({
  version: Schema.Literal(1),
  code: Schema.Literals([raw, cbor]),
  bytes: Schema.Uint8Array,
  multihash: Schema.Struct({
    code: Schema.Literal(sha256),
    digest: Schema.Uint8Array,
  }),
});

type Fields = typeof fields.Type;

const isCidData = Schema.is(
  fields.check(
    Schema.makeFilter(
      (cid) =>
        codec(cid.bytes) === cid.code &&
        Bytes.Equivalence(cid.bytes.subarray(4), cid.multihash.digest),
    ),
  ),
);

/** @internal */
export const equivalent = (left: CidLinkInput, right: CidLinkInput) =>
  Bytes.Equivalence(left.bytes, right.bytes);

/** @internal */
export const isDaslCid = (cid: CidLinkInput): cid is CidLink => isCidData(cid);

const hasLinkFields = (
  value: unknown,
): value is {
  readonly version: unknown;
  readonly code: unknown;
  readonly multihash: unknown;
  readonly bytes: unknown;
} =>
  Predicate.isObject(value) &&
  "version" in value &&
  "code" in value &&
  "multihash" in value &&
  "bytes" in value;

// A clone contains the four CID fields and the IPLD marker. Other maps can
// share byte arrays too and must retain all their fields on the wire.
/** @internal */
export const hasLinkMarker = (
  value: unknown,
): value is { readonly bytes: Uint8Array; readonly "/": Uint8Array } =>
  hasLinkFields(value) &&
  "/" in value &&
  Rec.keys(value).length === 5 &&
  Predicate.isUint8Array(value.bytes) &&
  value["/"] === value.bytes;

// Check the foreign method's result before treating the object as a CidLink.
const isTrue = Schema.is(Schema.Literal(true));

const matchesIdentity = Option.liftThrowable(
  (cid: CidLink) =>
    isTrue(cid.equals(cid)) && cid.toString() === cidString(cid),
);

const hasMethods = Schema.is(
  Schema.Struct({
    equals: Schema.declare((value): value is CidLink["equals"] =>
      Predicate.isFunction(value),
    ),
  }),
);

/** @internal */
export const isLink = (value: unknown): value is CidLink =>
  hasLinkFields(value) &&
  hasMethods(value) &&
  isCidData(value) &&
  Option.contains(matchesIdentity(value), true);

/** @internal */
export const isClonedLink = (
  value: unknown,
): value is Fields & { readonly "/": Uint8Array } =>
  hasLinkMarker(value) &&
  isCidData(value) &&
  !("equals" in value) &&
  !Rec.has<string, unknown>(value, "toString");

/** @internal */
export const isCborCid = (cid: CidLink): cid is CborCid =>
  cid.code === cbor && isDaslCid(cid);

class DigestError extends Data.TaggedError("DigestError")<{
  readonly cause: unknown;
}> {}

/** @internal */
export const isCidForBytes = (cid: CidLink, block: Uint8Array) =>
  Effect.tryPromise({
    try: () => crypto.subtle.digest("SHA-256", new Uint8Array(block)),
    catch: (cause) => new DigestError({ cause }),
  }).pipe(
    Effect.map((hash) =>
      Bytes.Equivalence(new Uint8Array(hash), cid.multihash.digest),
    ),
  );
