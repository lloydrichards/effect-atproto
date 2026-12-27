// https://atproto.com/specs/data-model#data-types and https://dasl.ing/drisl.html
import {
  Array as Arr,
  Effect,
  Equal,
  Predicate,
  Record as Rec,
  Result,
  Schema,
  String as Text,
} from "effect";
import { expect, it } from "vitest";
import { Car, LexCbor, Lexicon, Syntax } from "../src/index.js";
import {
  fixtureValue,
  parseLink,
  block,
  check,
  identify,
  text,
} from "./support/properties.js";
import fixtures from "./fixtures/data-model-fixtures.json" with { type: "json" };

it("preserves native links and bytes while applying a transforming schema", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const Event = LexCbor.from(
        Schema.Struct({
          seq: Schema.FiniteFromString,
          bytes: Schema.Uint8Array,
          cid: LexCbor.CidLink,
        }),
      );

      const cid = parseLink(
        "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
      );

      const bytes = new Uint8Array([1, 2, 3]);

      // Bytes from @atproto/lex-cbor 0.1.13.
      const wire = yield* Schema.decodeEffect(Schema.Uint8ArrayFromHex)(
        "a363636964d82a5825000171122071d8c9321428a923e42e25900bf53ea4ddf1060dfdfb4b86ca444063aeacda6763736571613465627974657343010203",
      );

      const record = yield* Schema.decodeEffect(Event)(wire);
      const encoded = yield* Schema.encodeEffect(Event)(record);

      expect(record.seq).toBe(4);
      expect(record.bytes).toEqual(bytes);
      expect(record.cid.equals(cid)).toBe(true);
      expect(encoded).toEqual(wire);
    }),
  ));

it("rejects invalid bytes, trailing values, or a schema mismatch", () => {
  const decodeEvent = Schema.decodeUnknownExit(
    LexCbor.from(Schema.Struct({ seq: Schema.Int })),
  );

  expect(decodeEvent(new Uint8Array([0xff]))._tag).toBe("Failure");
  expect(
    decodeEvent(Uint8Array.of(0xa1, 0x63, 0x73, 0x65, 0x71, 0x18, 42, 0))._tag,
  ).toBe("Failure");
  expect(
    decodeEvent(Uint8Array.of(0xa1, 0x63, 0x73, 0x65, 0x71, 0x62, 0x34, 0x32))
      ._tag,
  ).toBe("Failure");
});

it("decodes nested signed 64-bit limits without rounding and rejects overflow", () => {
  const decode = Schema.decodeUnknownResult(LexCbor.from(Schema.Unknown));

  // {"n": [2^63 - 1, -2^63]} with both integer arguments just below 2^63.
  const maximum = [0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  const overflow = [0x80, 0, 0, 0, 0, 0, 0, 0];

  const bytes = new Uint8Array([
    0xa1,
    0x61,
    0x6e,
    0x82,
    0x1b,
    ...maximum,
    0x3b,
    ...maximum,
  ]);

  expect(decode(bytes)).toEqual(
    Result.succeed({ n: [9223372036854775807n, -9223372036854775808n] }),
  );

  for (const prefix of [0x1b, 0x3b]) {
    expect(decode(new Uint8Array([0x81, prefix, ...overflow]))._tag).toBe(
      "Failure",
    );
  }
});

const Block = LexCbor.from(Schema.Unknown);

type Native =
  | Schema.Json
  | Uint8Array
  | LexCbor.CidLink
  | ReadonlyArray<Native>
  | { readonly [key: string]: Native };

const isJsonArray = (value: Schema.Json): value is Schema.JsonArray =>
  Arr.isArray(value);

const isJsonMap = (value: Schema.Json): value is Schema.JsonObject =>
  Predicate.isObject(value);

const fromBase64 = (value: string) =>
  fixtureValue(
    Schema.decodeResult(Schema.Uint8ArrayFromBase64)(
      Text.padEnd(value, Math.ceil(value.length / 4) * 4, "="),
    ),
  );

function nativeFixture(value: Schema.Json): Native {
  if (isJsonArray(value)) return Arr.map(value, nativeFixture);

  if (!isJsonMap(value)) return value;

  const link = value["$link"];
  const bytes = value["$bytes"];

  if (Predicate.isString(link)) return parseLink(link);

  if (Predicate.isString(bytes)) return fromBase64(bytes);

  return Rec.map(value, nativeFixture);
}

it.each(fixtures)("matches official JSON, CBOR and block CID $cid", (fixture) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const json = yield* Schema.decodeEffect(Lexicon.JsonObject)(fixture.json);

      const expected = nativeFixture(json);
      const bytes = fromBase64(fixture.cbor_base64);

      const cid = yield* Schema.decodeEffect(LexCbor.CidLinkFromString)(
        fixture.cid,
      );

      expect(yield* Schema.decodeEffect(Block)(bytes)).toEqual(expected);
      const encoded = yield* Schema.encodeEffect(Block)(expected);

      expect(encoded).toEqual(bytes);

      // Car.write independently verifies that the actual bytes hash to the fixture CID.
      const archive = yield* Car.write([cid], [{ cid, bytes: encoded }]);

      expect((yield* Car.read(archive)).roots[0]?.toString()).toBe(fixture.cid);
    }),
  ),
);

it.each([
  ["non-minimal integer", "1800"],
  ["undefined", "f7"],
  ["integral float", "f93c00"],
  ["indefinite array", "9fff"],
  ["invalid UTF-8", "61ff"],
  ["duplicate map key", "a2616101616102"],
  ["non-text map key", "a10102"],
  ["unknown tag", "c001"],
  ["tag 42 without a byte string", "d82a00"],
  ["truncated CID", "d82a4100"],
  ["truncated text", "6300"],
  ["truncated map", "a16161"],
])("rejects %s before applying the caller schema", (_, hex) => {
  const bytes = fixtureValue(
    Schema.decodeResult(Schema.Uint8ArrayFromHex)(hex),
  );

  expect(Schema.decodeResult(Block)(bytes)._tag).toBe("Failure");
});

it("sorts map keys by UTF-8 byte length then bytes and preserves special keys", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const value = { é: 1, z: 2, aa: 3, ["__proto__"]: 4 };
      const encoded = yield* Schema.encodeEffect(Block)(value);

      expect(
        yield* Schema.encodeEffect(Schema.Uint8ArrayFromHex)(encoded),
      ).toBe("a4617a026261610362c3a901695f5f70726f746f5f5f04");
      expect(yield* Schema.decodeEffect(Block)(encoded)).toEqual(value);
    }),
  ));

it.each([
  [0, 1],
  [23, 1],
  [24, 2],
  [255, 2],
  [256, 3],
  [65535, 3],
  [65536, 5],
  [0xffffffff, 5],
  [0x100000000, 9],
  [Number.MAX_SAFE_INTEGER - 1, 9],
] as const)(
  "uses the shortest integer width on both sides of boundary %i",
  (n, width) =>
    Effect.runPromise(
      Effect.forEach(
        [n, -1 - n],
        (value) =>
          Effect.gen(function* () {
            const bytes = yield* Schema.encodeEffect(Block)(value);

            expect(bytes).toHaveLength(width);
            expect(yield* Schema.decodeEffect(Block)(bytes)).toBe(value);
          }),
        { discard: true },
      ),
    ),
);

const scalar = Schema.Union([
  Schema.Null,
  Schema.Boolean,
  Schema.Int,
  text,
  Schema.Uint8Array,
]);

type Nested =
  | typeof scalar.Type
  | ReadonlyArray<Nested>
  | { readonly [key: string]: Nested };

const nested: Schema.Schema<Nested> = Schema.suspend(() =>
  Schema.Union([scalar, Schema.Array(nested), Schema.Record(text, nested)]),
);

it("preserves nested values regardless of map insertion order", () =>
  check(
    Schema.Struct({ data: nested, label: text, seq: Schema.Int }),
    ({ data, label, seq }) =>
      Effect.gen(function* () {
        const record = { data, label, seq };
        const bytes = yield* Schema.encodeEffect(Block)(record);

        const reordered = yield* Schema.encodeEffect(Block)({
          seq,
          label,
          data,
        });

        return (
          Equal.equals(bytes, reordered) &&
          Equal.equals(record, yield* Schema.decodeEffect(Block)(bytes))
        );
      }),
    500,
  ).pipe(Effect.runPromise));

it("rejects unsupported CID versions, codecs, hashes and digest sizes", () =>
  check(block, (input) =>
    Effect.gen(function* () {
      const cid = yield* identify(input);
      const wire = yield* Schema.encodeEffect(Block)(cid);
      const start = wire.length - cid.bytes.length;
      const decode = Schema.decodeResult(Block);

      // Change each fixed CID field independently, keeping a complete tag 42.
      for (const [offset, invalid] of [
        [0, 2],
        [1, 0x70],
        [2, 0x13],
        [3, 31],
      ] as const) {
        const altered = wire.slice();
        altered[start + offset] = invalid;

        if (Result.isSuccess(decode(altered))) return false;
      }

      // DAG-PB shares the digest suffix with the two supported codecs.
      return !Schema.is(Syntax.Cid)("bafybei" + Text.slice(cid.toString(), 7));
    }),
  ).pipe(Effect.runPromise));

it("encodes the same values it validates in open maps and arrays", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let reads = 0;

      const data = {
        get n() {
          return ++reads === 1 ? 7 : 1.9;
        },
      };

      const bytes = yield* Schema.encodeEffect(Block)({ items: [data] });

      expect(yield* Schema.decodeEffect(Block)(bytes)).toEqual({
        items: [{ n: 7 }],
      });
      expect(reads).toBe(1);
    }),
  ));

it("encodes array indices even when a custom iterator changes their order", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const items = [1, 2];
      items[Symbol.iterator] = () => [2, 1].values();

      const bytes = yield* Schema.encodeEffect(Block)(items);
      expect(bytes).toEqual(Uint8Array.of(0x82, 1, 2));
    }),
  ));

it("preserves ordinary maps when two fields share a byte array", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const bytes = Uint8Array.of(9, 3);
      const shared = { "/": bytes, bytes };
      const record = [shared, shared];
      const encoded = yield* Schema.encodeEffect(Block)(record);

      expect(yield* Schema.decodeEffect(Block)(encoded)).toEqual(record);
    }),
  ));

it("encodes cloned links as native links in open and typed records", () =>
  check(block, (input) =>
    Effect.gen(function* () {
      const ref = yield* identify(input);
      const typed = LexCbor.from(Schema.Struct({ ref: LexCbor.CidLink }));
      const expected = yield* Schema.encodeEffect(typed)({ ref });
      const copy = structuredClone({ ref });
      const bytes = yield* Schema.encodeEffect(Block)(copy);
      const encoded = yield* Schema.encodeEffect(typed)(copy);
      const decoded = yield* Schema.decodeEffect(typed)(bytes);
      const restored = yield* Schema.decodeEffect(LexCbor.CidLink)(copy.ref);

      return (
        Equal.equals(bytes, expected) &&
        Equal.equals(encoded, expected) &&
        !Schema.is(LexCbor.CidLink)(copy.ref) &&
        restored.equals(ref) &&
        decoded.ref.equals(ref)
      );
    }),
  ).pipe(Effect.runPromise));

it("rejects unsupported native values at any depth", () => {
  const cyclic: Array<Native> = [];
  cyclic.push(cyclic);

  for (const item of [
    Symbol("unsupported"),
    1n,
    1n << 53n,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
    undefined,
    { value: undefined },
    new Map(),
    { ["\ud800"]: 1 },
    "\ud800",
    cyclic,
  ]) {
    expect(Schema.encodeResult(Block)({ nested: [item] })._tag).toBe("Failure");
  }
});

it("compares current link bytes and requires boolean identity from native links", () => {
  const cid = "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4";
  const a = parseLink(cid);
  const b = parseLink(cid);
  expect(LexCbor.CidLinkEquivalence(a, b)).toBe(true);
  b.bytes.fill(0, 4);
  expect(Schema.is(LexCbor.CidLink)(b)).toBe(true);
  expect(a.toString()).not.toBe(b.toString());
  expect(LexCbor.CidLinkEquivalence(a, b)).toBe(false);
  expect(a.equals(b)).toBe(false);

  const { bytes, code, multihash, version } = a;

  const invalid = {
    bytes,
    code,
    multihash,
    version,
    equals: () => "yes",
    toString: () => cid,
  };

  expect(Schema.is(LexCbor.CidLink)(invalid)).toBe(false);
  expect(Schema.decodeUnknownResult(LexCbor.CidLink)(invalid)._tag).toBe(
    "Failure",
  );
});
