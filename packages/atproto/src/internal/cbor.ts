import {
  Array as Arr,
  Effect,
  flow,
  Predicate,
  Record as Rec,
  Schema,
  SchemaIssue,
} from "effect";
import type { CidLink } from "../LexCbor.js";
import {
  cidLength,
  decodeCid,
  isLink,
  isClonedLink,
  hasLinkMarker,
} from "./cid.js";

const linkTag = 42;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const ObjectInput = Schema.declare(Predicate.isObject);

const InputMap = ObjectInput.check(
  Schema.makeFilter(
    (value) => {
      const prototype: unknown = Object.getPrototypeOf(value);

      return (
        (prototype === Object.prototype || prototype === null) &&
        !hasLinkMarker(value)
      );
    },
    { message: "Expected an AT Protocol data map." },
  ),
);

/** @internal */
export const isMap = Schema.is(InputMap);

// TextEncoder would silently replace an unpaired surrogate with U+FFFD.
const Text = Schema.String.check(Schema.isPattern(/^[^\uD800-\uDFFF]*$/u));

type Value =
  | bigint
  | null
  | boolean
  | number
  | string
  | Uint8Array
  | CidLink
  | Array<Value>
  | { readonly [key: string]: Value | undefined };

/** @internal */
export const isText = Schema.is(Text);

const integerLimit = 1n << 63n;

const Int64 = Schema.BigInt.check(
  Schema.isBetweenBigInt({
    minimum: -integerLimit,
    maximum: integerLimit - 1n,
  }),
);

// Decode one level at a time. Traversing a recursive schema before checking
// container identity would follow cycles and read getters more than once.
const Input = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Int,
  Int64,
  Text,
  Schema.declare(Predicate.isObjectOrArray),
]);

const isInput = Schema.is(Input);

// Capture each field once so encoding uses the same values we validated.
function capture(node: typeof Input.Type, ancestors: Set<object>): Value {
  if (!Predicate.isObjectOrArray(node)) return node;

  // The optional repository writer treats identical "/" and "bytes" references
  // as a CID. Give ordinary byte fields distinct views without copying the data.
  if (Predicate.isUint8Array(node)) return node.subarray();

  if (isLink(node) || isClonedLink(node)) return decodeCid(node.bytes);

  // Only ancestors are cycles, since separate fields can share an array or map.
  if (ancestors.has(node)) throw new TypeError("Cyclic CBOR value.");
  ancestors.add(node);

  const result = Arr.isArray(node)
    ? Arr.map(node, (item) => {
        if (!isInput(item)) throw new TypeError("Invalid CBOR array item.");

        return capture(item, ancestors);
      })
    : captureMap(node, ancestors);

  ancestors.delete(node);

  return result;
}

function captureMap(node: typeof ObjectInput.Type, ancestors: Set<object>) {
  if (!isMap(node)) throw new TypeError("Expected an AT Protocol data map.");
  const entries = new Map<string, Value | undefined>();

  for (const [key, item] of Rec.toEntries(node)) {
    if (!isText(key)) throw new TypeError("Invalid CBOR map key.");

    if (item !== undefined && !isInput(item))
      throw new TypeError("Invalid CBOR map value.");

    entries.set(key, item === undefined ? undefined : capture(item, ancestors));
  }

  return Rec.fromEntries(entries);
}

const invalidInput = (cause: unknown) =>
  new Schema.SchemaError(
    new SchemaIssue.InvalidValue({
      message: Predicate.isError(cause) ? cause.message : String(cause),
    }),
  );

/** @internal */
export const prepareValue = flow(
  Schema.decodeUnknownEffect(Input),
  Effect.flatMap((value) =>
    Effect.try({
      try: () => capture(value, new Set()),
      catch: invalidInput,
    }),
  ),
);

/** @internal */
export const prepareMap = flow(
  Schema.decodeUnknownEffect(ObjectInput),
  Effect.flatMap((value) =>
    Effect.try({
      try: () => captureMap(value, new Set([value])),
      catch: invalidInput,
    }),
  ),
);

// DRISL uses the length of the UTF-8 encoding, then lexicographic byte order.
function compareKeys(left: Uint8Array, right: Uint8Array) {
  if (left.length !== right.length) return left.length - right.length;

  for (let i = 0; i < left.length; i++) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0);

    if (delta !== 0) return delta;
  }

  return 0;
}

/** @internal */
export function encode(
  value: Value,
  mode: "value" | "event" = "value",
): Uint8Array {
  const chunks: Array<Uint8Array> = [];

  function head(major: number, argument: number | bigint) {
    const prefix = major << 5;

    if (argument > 0xffffffff) {
      const bytes = new Uint8Array(9);
      bytes[0] = prefix | 27;
      new DataView(bytes.buffer).setBigUint64(1, BigInt(argument));
      chunks.push(bytes);

      return;
    }

    const n = Number(argument);

    if (n < 24) chunks.push(Uint8Array.of(prefix | n));
    else if (n < 256) chunks.push(Uint8Array.of(prefix | 24, n));
    else if (n < 65536) chunks.push(Uint8Array.of(prefix | 25, n >>> 8, n));
    else
      chunks.push(Uint8Array.of(prefix | 26, n >>> 24, n >>> 16, n >>> 8, n));
  }

  function write(node: Value): void {
    if (node === null) chunks.push(Uint8Array.of(0xf6));
    else if (Predicate.isBigInt(node)) {
      if (mode !== "event")
        throw new TypeError("CBOR encoding requires safe integer numbers.");

      if (node < 0n) head(1, -1n - node);
      else head(0, node);
    } else if (Predicate.isBoolean(node)) {
      chunks.push(Uint8Array.of(node ? 0xf5 : 0xf4));
    } else if (Predicate.isNumber(node)) {
      if (node < 0) head(1, -1 - node);
      else head(0, node);
    } else if (Predicate.isString(node)) {
      const bytes = encoder.encode(node);
      head(3, bytes.length);
      chunks.push(bytes);
    } else if (Predicate.isUint8Array(node)) {
      head(2, node.length);
      chunks.push(node);
    } else if (isLink(node)) {
      head(6, linkTag);
      head(2, cidLength + 1);
      chunks.push(Uint8Array.of(0), node.bytes);
    } else if (Arr.isArray(node)) {
      head(4, node.length);

      for (const item of node) write(item);
    } else {
      const entries: Array<{ key: Uint8Array; item: Value }> = [];

      for (const [key, item] of Rec.toEntries(node)) {
        if (item === undefined && mode === "event") continue;

        if (item === undefined)
          throw new TypeError("Undefined CBOR map value.");

        entries.push({ key: encoder.encode(key), item });
      }

      entries.sort((a, b) => compareKeys(a.key, b.key));
      head(5, entries.length);

      for (const { key, item } of entries) {
        head(3, key.length);
        chunks.push(key);
        write(item);
      }
    }
  }

  write(value);

  const output = new Uint8Array(
    Arr.reduce(chunks, 0, (n, chunk) => n + chunk.length),
  );

  let offset = 0;

  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }

  return output;
}

/** @internal */
export function readFirst(bytes: Uint8Array): readonly [Value, Uint8Array] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  // DataView bounds-checks each fixed-width read. Check variable lengths
  // against the remaining input before reading any container elements.
  function argument(info: number) {
    if (info < 24) return info;

    if (info > 27) throw new TypeError("Invalid or indefinite CBOR item.");
    const start = offset;
    offset += 1 << (info - 24);

    let n: number | bigint;

    switch (info) {
      case 24:
        n = view.getUint8(start);
        break;
      case 25:
        n = view.getUint16(start);
        break;
      case 26:
        n = view.getUint32(start);
        break;
      default:
        n = view.getBigUint64(start);
    }

    const minimum = [24, 256, 65536, 0x100000000][info - 24];

    if (minimum === undefined || n < minimum)
      throw new TypeError("Nonminimal CBOR argument.");

    return n;
  }

  function read(): Value {
    const head = view.getUint8(offset++);

    if (head === 0xf4) return false;

    if (head === 0xf5) return true;

    if (head === 0xf6) return null;
    const major = head >> 5;

    if (major === 7)
      throw new TypeError("Unsupported CBOR simple value or float.");

    const n = argument(head & 31);

    if (major <= 1) {
      if (Predicate.isBigInt(n)) {
        if (n >= integerLimit)
          throw new RangeError("Expected a signed 64-bit integer.");
        const integer = major === 0 ? n : -1n - n;

        return Number.isSafeInteger(Number(integer))
          ? Number(integer)
          : integer;
      }

      return major === 0 ? n : -1 - n;
    }

    if (Predicate.isBigInt(n) || (major !== 6 && n > bytes.length - offset))
      throw new RangeError("Truncated CBOR item.");

    switch (major) {
      case 2:
      case 3: {
        const data = bytes.subarray(offset, offset + n);
        offset += n;

        return major === 2 ? new Uint8Array(data) : decoder.decode(data);
      }

      case 4: {
        const list: Array<Value> = [];

        for (let i = 0; i < n; i++) list.push(read());

        return list;
      }

      case 5: {
        const map = new Map<string, Value>();

        for (let i = 0; i < n; i++) {
          const key = read();

          if (!Predicate.isString(key) || map.has(key))
            throw new TypeError("Expected unique string CBOR map keys.");
          map.set(key, read());
        }

        return Rec.fromEntries(map);
      }

      case 6: {
        if (n !== linkTag) throw new TypeError("Unknown CBOR tag.");
        const data = read();

        if (
          !Predicate.isUint8Array(data) ||
          data[0] !== 0 ||
          data.length !== cidLength + 1
        )
          throw new TypeError("Expected a zero-prefixed binary CID.");

        return decodeCid(data.subarray(1));
      }

      default:
        throw new TypeError("Unknown CBOR major type.");
    }
  }

  return [read(), bytes.subarray(offset)];
}

/** @internal */
export function decode(bytes: Uint8Array) {
  const [value, rest] = readFirst(bytes);

  if (rest.length) throw new TypeError("Unexpected trailing CBOR data.");

  return value;
}
