// https://ipld.io/specs/transport/car/carv1/
import { Effect, Equal, Option, Schema, String as Text } from "effect";
import { expect, it } from "vitest";
import { Car, LexCbor } from "../src/index.js";
import { parseLink, block, check, identify } from "./support/properties.js";

const fromHex = (hex: string) =>
  Schema.decodeEffect(Schema.Uint8ArrayFromHex)(hex).pipe(Effect.orDie);

const postCid =
  "0171122071d8c9321428a923e42e25900bf53ea4ddf1060dfdfb4b86ca444063aeacda67";

const rawCid =
  "01551220039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81";

const largeCid =
  "015512203dda91eed5037a3aac1f0d1e416a904ac936baf6f650606093be4de22ca87002";

const post = "a164746578746548656c6c6f";

// A CAR v1 fixture written by the official @atproto/car writer.
const header = `63a265726f6f747382d82a582500${postCid}d82a582500${rawCid}6776657273696f6e01`;
const postHeader = `3aa265726f6f747381d82a582500${postCid}6776657273696f6e01`;
const postBlock = `30${postCid}${post}`;
const rawBlock = `27${rawCid}010203`;
const largeData = Text.repeat("aa", 97);
const largeBlock = `8501${largeCid}${largeData}`;
const readHex = (hex: string) => fromHex(hex).pipe(Effect.flatMap(Car.read));

it("writes the same headers and multibyte sections as the reference writer", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fixture = yield* fromHex(
        header + largeBlock + postBlock + rawBlock,
      );

      const archive = yield* Car.read(fixture);

      expect(yield* Car.write(archive.roots, archive.blocks)).toEqual(fixture);
    }),
  ));

it("preserves verified roots and bytes and rejects changed content", () =>
  check(block, (input) =>
    Effect.gen(function* () {
      const cid = yield* identify(input);
      const { bytes } = input;
      const encoded = yield* Car.write([cid], [{ cid, bytes }]);
      const archive = yield* Car.read(encoded);
      const changed = Uint8Array.of(...bytes, 1);

      const error = yield* Effect.flip(
        Car.write([cid], [{ cid, bytes: changed }]),
      );

      return (
        archive.roots[0]?.equals(cid) === true &&
        Equal.equals(archive.get(cid), Option.some(bytes)) &&
        error.cid === cid.toString()
      );
    }),
  ).pipe(Effect.runPromise));

it("requires the actual root block even when two links have the same display string", () =>
  check(block, (input) =>
    Effect.gen(function* () {
      const root = yield* identify(input);
      const bytes = Uint8Array.of(...input.bytes, 1);
      const other = yield* identify({ ...input, bytes });

      const misleading = {
        version: other.version,
        code: other.code,
        multihash: other.multihash,
        bytes: other.bytes,
        equals: () => false,
        toString: () => root.toString(),
      };

      const missing = yield* Effect.flip(Car.write([root], []));

      const error = yield* Effect.flip(
        Car.write([root], [{ cid: misleading, bytes }]),
      );

      return (
        error.cid === root.toString() &&
        error.message === missing.message &&
        !Schema.is(LexCbor.CidLink)(misleading)
      );
    }),
  ).pipe(Effect.runPromise));

it("reads multiple roots, duplicate blocks, and multibyte section lengths", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const archive = yield* readHex(
        header + largeBlock + postBlock + rawBlock + postBlock,
      );

      const [record, raw] = archive.roots;

      const large = parseLink(
        "bafkreib53ki65vidpi5kyhyndzawveckze3lv5xwkbqgbe56jxrczkdqai",
      );

      expect(record?.toString()).toBe(
        "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
      );
      expect(raw?.toString()).toBe(
        "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe",
      );

      const Record = LexCbor.from(Schema.Struct({ text: Schema.String }));

      const bytes = yield* Effect.fromOption(
        Option.flatMap(Option.fromNullishOr(record), archive.get),
      );

      const decoded = yield* Schema.decodeEffect(Record)(bytes);
      const expectedLarge = yield* fromHex(largeData);

      expect(decoded).toEqual({ text: "Hello" });
      expect(archive.get(large)).toEqual(Option.some(expectedLarge));
    }),
  ));

it("reports the byte offset of a block with a mismatched hash", () =>
  Effect.runPromise(
    Effect.flip(readHex(header + postBlock + `27${rawCid}010204`)),
  ).then((error) => {
    expect(error).toBeInstanceOf(Car.DecodeError);
    expect(error.offset).toBe(149);
    expect(error.message).toContain("do not match");
  }));

it("rejects archives with a missing root block", () =>
  Effect.runPromise(Effect.flip(readHex(header + postBlock))).then((error) => {
    expect(error).toBeInstanceOf(Car.DecodeError);
    expect(error.offset).toBe(0);
    expect(error.message).toContain("missing its declared root");
  }));

it.each([
  ["root", header + postBlock + rawBlock, 0],
  ["block", postHeader + postBlock + rawBlock, 108],
] as const)("rejects a raw %s in CBOR-only mode", (kind, hex, offset) =>
  Effect.runPromise(
    fromHex(hex).pipe(
      Effect.flatMap((bytes) => Car.read(bytes, { cborOnly: true })),
      Effect.flip,
    ),
  ).then((error) => {
    expect(error).toBeInstanceOf(Car.DecodeError);
    expect(error.offset).toBe(offset);
    expect(error.message).toContain(`DAG-CBOR ${kind}`);
  }),
);

it.each([
  ["empty file", ""],
  ["truncated section", "8001"],
  ["nonminimal varint", "9100a265726f6f7473806776657273696f6e01"],
  ["unsupported version", "11a265726f6f7473806776657273696f6e02"],
])("returns a typed failure for %s", (_, hex) =>
  Effect.runPromise(Effect.flip(readHex(hex))).then((error) => {
    expect(error).toBeInstanceOf(Car.DecodeError);
    expect(error.offset).toBe(0);
  }),
);
