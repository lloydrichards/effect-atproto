import {
  Array as Arr,
  Effect,
  flow,
  Option,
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

const isInvalid = Schema.is(Schema.instanceOf(SchemaIssue.InvalidValue));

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
  | typeof Scalar.Type
  | Uint8Array
  | CidLink
  | Array<Value>
  | ValueMap;

/** @internal Event encoding skips undefined fields. Value encoding rejects them. */
export type ValueMap = { readonly [key in string]?: Value };

/** @internal */
export const isText = Schema.is(Text);

const integerLimit = 1n << 63n;

const Int64 = Schema.BigInt.check(
  Schema.isBetweenBigInt({
    minimum: -integerLimit,
    maximum: integerLimit - 1n,
  }),
);

const Scalar = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Int,
  Int64,
  Text,
]);

// Decode one level at a time. Traversing a recursive schema before checking
// container identity would follow cycles and read getters more than once.
const Input = Schema.Union([Scalar, Schema.declare(Predicate.isObjectOrArray)]);

const isInput = Schema.is(Input);

// Only failures allocate a wrapper during traversal. Decoded maps are plain
// objects, so even a wire value with issue-like fields cannot signal failure.
type Checked<A> = A | SchemaIssue.InvalidValue;

const invalid = (message: string) => new SchemaIssue.InvalidValue({ message });

// Properties can be getters. DataView, fatal UTF-8 decoding and allocation can
// also throw. Keep these JavaScript failures separate from invalid wire values.
const checked = Effect.fnUntraced(function* <A>(run: () => Checked<A>) {
  const result = yield* Effect.try({
    try: run,
    catch: (cause) =>
      new SchemaIssue.InvalidValue({
        message: Predicate.isError(cause) ? cause.message : String(cause),
      }),
  });

  if (isInvalid(result)) return yield* Effect.fail(result);

  return result;
});

// Capture each field once so encoding uses the same values we validated.
interface Capture {
  readonly ancestors: Set<object>;
  readonly mode: "cbor" | "record" | "write";
}

function capture(node: typeof Input.Type, state: Capture): Checked<Value> {
  if (!Predicate.isObjectOrArray(node)) return node;

  // The optional repository writer treats identical "/" and "bytes" references
  // as a CID. Give ordinary byte fields distinct views without copying the data.
  if (Predicate.isUint8Array(node)) return node.subarray();

  // The RecordInput guard must only narrow links that already have methods.
  // Encoding and staging can restore those methods on the captured copy.
  if (isLink(node) || (state.mode !== "record" && isClonedLink(node))) {
    const cid = decodeCid(node.bytes);

    return Option.isSome(cid) ? cid.value : invalid("Expected a DASL CID.");
  }

  // Only ancestors are cycles, since separate fields can share an array or map.
  if (state.ancestors.has(node)) return invalid("Cyclic CBOR value.");
  state.ancestors.add(node);

  const result = Arr.isArray(node)
    ? captureArray(node, state)
    : captureMap(node, state);

  state.ancestors.delete(node);

  return result;
}

function captureArray(node: ReadonlyArray<unknown>, state: Capture) {
  const values: Array<Value> = [];

  for (let i = 0, length = node.length; i < length; i++) {
    const item = node[i];

    if (!isInput(item)) return invalid("Invalid CBOR array item.");
    const value = capture(item, state);

    if (isInvalid(value)) return value;
    values.push(value);
  }

  return values;
}

function captureMap(node: typeof ObjectInput.Type, state: Capture) {
  if (!isMap(node)) return invalid("Expected an AT Protocol data map.");
  const entries = new Map<string, ValueMap[string]>();

  for (const [key, item] of Rec.toEntries(node)) {
    if (!isText(key)) return invalid("Invalid CBOR map key.");

    if (state.mode !== "cbor" && (key === "$bytes" || key === "$link"))
      return invalid(
        "Expected native bytes or a CID link instead of a JSON wrapper.",
      );

    if (item !== undefined && !isInput(item))
      return invalid("Invalid CBOR map value.");

    const value = item === undefined ? undefined : capture(item, state);

    if (isInvalid(value)) return value;
    entries.set(key, value);
  }

  return Rec.fromEntries(entries);
}

const invalidInput = (issue: SchemaIssue.InvalidValue) =>
  new Schema.SchemaError(issue);

const valueInput = (mode: Capture["mode"]) =>
  flow(
    Schema.decodeUnknownEffect(Input),
    Effect.flatMap((value) =>
      checked(() => capture(value, { ancestors: new Set(), mode })).pipe(
        Effect.mapError(invalidInput),
      ),
    ),
  );

/** @internal */
export const prepareValue = valueInput("cbor");

/** @internal */
export const prepareMap = flow(
  Schema.decodeUnknownEffect(ObjectInput),
  Effect.flatMap((value) =>
    checked(() =>
      captureMap(value, { ancestors: new Set([value]), mode: "cbor" }),
    ).pipe(Effect.mapError(invalidInput)),
  ),
);

/** @internal */
export const prepareRecordValue = valueInput("record");

/** @internal */
export const prepareWrite = valueInput("write");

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
export function encode(value: Value, mode: "value" | "event" = "value") {
  return checked(() => {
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

    function writeMap(node: ValueMap): Checked<true> {
      const entries: Array<{ key: Uint8Array; item: Value }> = [];

      for (const [key, item] of Rec.toEntries(node)) {
        if (item === undefined && mode === "event") continue;

        if (item === undefined) return invalid("Undefined CBOR map value.");

        entries.push({ key: encoder.encode(key), item });
      }

      entries.sort((a, b) => compareKeys(a.key, b.key));
      head(5, entries.length);

      for (const { key, item } of entries) {
        head(3, key.length);
        chunks.push(key);
        const written = write(item);

        if (written !== true) return written;
      }

      return true;
    }

    function writeList(list: ReadonlyArray<Value>): Checked<true> {
      head(4, list.length);

      for (const item of list) {
        const written = write(item);

        if (written !== true) return written;
      }

      return true;
    }

    function write(node: Value): Checked<true> {
      if (node === null) chunks.push(Uint8Array.of(0xf6));
      else if (Predicate.isBigInt(node)) {
        if (mode !== "event")
          return invalid("CBOR encoding requires safe integer numbers.");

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
      } else if (Arr.isArray(node)) return writeList(node);
      else return writeMap(node);

      return true;
    }

    const written = write(value);

    if (written !== true) return written;

    const output = new Uint8Array(
      Arr.reduce(chunks, 0, (n, chunk) => n + chunk.length),
    );

    let offset = 0;

    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }

    return output;
  });
}

function readInteger(
  major: number,
  n: number | bigint,
): Checked<number | bigint> {
  if (Predicate.isBigInt(n)) {
    if (n >= integerLimit) return invalid("Expected a signed 64-bit integer.");
    const integer = major === 0 ? n : -1n - n;

    return Number.isSafeInteger(Number(integer)) ? Number(integer) : integer;
  }

  return major === 0 ? n : -1 - n;
}

/** @internal */
export function readFirst(bytes: Uint8Array) {
  return checked(() => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;

    // DataView bounds-checks each fixed-width read. Check variable lengths
    // against the remaining input before reading any container elements.
    function argument(info: number): Checked<number | bigint> {
      if (info < 24) return info;

      if (info > 27) return invalid("Invalid or indefinite CBOR item.");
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
        return invalid("Nonminimal CBOR argument.");

      return n;
    }

    function readArray(n: number): Checked<Value> {
      const list: Array<Value> = [];

      for (let i = 0; i < n; i++) {
        const item = read();

        if (isInvalid(item)) return item;
        list.push(item);
      }

      return list;
    }

    function readMap(n: number): Checked<Value> {
      const map = new Map<string, Value>();

      for (let i = 0; i < n; i++) {
        const key = read();

        if (isInvalid(key)) return key;

        if (!Predicate.isString(key) || map.has(key))
          return invalid("Expected unique string CBOR map keys.");
        const value = read();

        if (isInvalid(value)) return value;
        map.set(key, value);
      }

      return Rec.fromEntries(map);
    }

    function readLink(n: number): Checked<Value> {
      if (n !== linkTag) return invalid("Unknown CBOR tag.");
      const data = read();

      if (isInvalid(data)) return data;

      if (
        !Predicate.isUint8Array(data) ||
        data[0] !== 0 ||
        data.length !== cidLength + 1
      )
        return invalid("Expected a zero-prefixed binary CID.");

      const cid = decodeCid(data.subarray(1));

      return Option.isSome(cid) ? cid.value : invalid("Expected a DASL CID.");
    }

    function read(): Checked<Value> {
      const head = view.getUint8(offset++);

      if (head === 0xf4) return false;

      if (head === 0xf5) return true;

      if (head === 0xf6) return null;
      const major = head >> 5;

      if (major === 7)
        return invalid("Unsupported CBOR simple value or float.");

      const n = argument(head & 31);

      if (isInvalid(n)) return n;

      if (major <= 1) return readInteger(major, n);

      if (Predicate.isBigInt(n) || (major !== 6 && n > bytes.length - offset))
        return invalid("Truncated CBOR item.");

      switch (major) {
        case 2:
        case 3: {
          const data = bytes.subarray(offset, offset + n);
          offset += n;

          return major === 2 ? new Uint8Array(data) : decoder.decode(data);
        }

        case 4:
          return readArray(n);
        case 5:
          return readMap(n);
        case 6:
          return readLink(n);
        default:
          return invalid("Unknown CBOR major type.");
      }
    }

    const value = read();

    if (isInvalid(value)) return value;

    return [value, bytes.subarray(offset)] as const;
  });
}

/** @internal */
export const decode = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const [value, rest] = yield* readFirst(bytes);

  if (rest.length)
    return yield* Effect.fail(
      new SchemaIssue.InvalidValue({
        message: "Unexpected trailing CBOR data.",
      }),
    );

  return value;
});
