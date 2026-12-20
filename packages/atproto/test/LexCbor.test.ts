import { encode } from "@atproto/lex-cbor";
import { parseCid } from "@atproto/lex-data";
import { Effect, Result, Schema } from "effect";
import { expect, it } from "vitest";
import { LexCbor } from "../src/index.js";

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

      const cid = parseCid(
        "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
      );

      const bytes = new Uint8Array([1, 2, 3]);
      const wire = { seq: "4", bytes, cid };

      const record = yield* Schema.decodeEffect(Event)(encode(wire));
      const encoded = yield* Schema.encodeEffect(Event)(record);

      expect(record.seq).toBe(4);
      expect(record.bytes).toEqual(bytes);
      expect(record.cid.equals(cid)).toBe(true);
      expect(encoded).toEqual(encode(wire));
    }),
  ));

it("rejects invalid bytes, trailing values, or a schema mismatch", () => {
  const decodeEvent = Schema.decodeUnknownExit(
    LexCbor.from(Schema.Struct({ seq: Schema.Int })),
  );

  expect(decodeEvent(new Uint8Array([0xff]))._tag).toBe("Failure");
  expect(decodeEvent(new Uint8Array([...encode({ seq: 42 }), 0x00]))._tag).toBe(
    "Failure",
  );
  expect(decodeEvent(encode({ seq: "42" }))._tag).toBe("Failure");
});

it("reports unsupported CBOR values as schema issues when encoding", () => {
  const encodeValue = Schema.encodeExit(LexCbor.from(Schema.Unknown));

  expect(encodeValue(1.5)._tag).toBe("Failure");
  expect(encodeValue(Symbol("unsupported"))._tag).toBe("Failure");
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

  expect(decode(new Uint8Array([0xf9, 0x3e, 0x00]))._tag).toBe("Failure");
});
