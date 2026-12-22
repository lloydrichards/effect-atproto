import { Effect, Equal, Schema } from "effect";
import { expect, it } from "vitest";
import { LexiconJson } from "../src/index.js";
import { check, extension } from "./support/properties.js";

// https://atproto.com/specs/data-model — wire values and Lexicon unknown roots.
// test/interop/fixtures.mjs checks the official valid and invalid JSON cases.
it("preserves nested JSON data through decoding and encoding", () =>
  check(extension, (fields) =>
    Effect.gen(function* () {
      const wire = { fields };
      const expected = structuredClone(wire);
      const decoded = yield* Schema.decodeEffect(LexiconJson.JsonObject)(wire);

      return Equal.equals(
        yield* Schema.encodeEffect(LexiconJson.JsonObject)(decoded),
        expected,
      );
    }),
  ).pipe(Effect.runPromise));

const recordCid = "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4";
const rawCid = "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe";

const blob = {
  $type: "blob",
  ref: { $link: rawCid },
  mimeType: "image/png",
  size: 6,
};

it("round-trips unknown fields, nested arrays, and compound JSON wire shapes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const wire = {
        $type: "com.example.record",
        $future: "keep me",
        fields: {
          maximum: Number.MAX_SAFE_INTEGER,
          values: [0, false, null, "", {}, { $link: recordCid }],
          padded: { $bytes: "AP8=" },
          unpadded: { $bytes: "AP8" },
          empty: { $bytes: "" },
          blob,
        },
      };

      const value = yield* Schema.decodeEffect(LexiconJson.JsonObject)(wire);

      expect(value).toEqual(wire);
      expect(yield* Schema.encodeEffect(LexiconJson.JsonObject)(value)).toEqual(
        wire,
      );
    }),
  ));

it.each([null, 1, ["a", "b"], { $link: recordCid }, { $bytes: "AP8" }, blob])(
  "rejects a non-map Lexicon unknown root %j",
  (wire) => {
    expect(Schema.is(LexiconJson.JsonObject)(wire)).toBe(false);
    expect(Schema.is(LexiconJson.JsonValue)(wire)).toBe(true);
  },
);

it.each([
  { nested: [Number.MAX_SAFE_INTEGER + 1] },
  { nested: new Uint8Array([1, 2]) },
  { nested: { $bytes: "Ab-=" } },
  { nested: { $bytes: "A" } },
  { nested: { $bytes: "YQ=" } },
  { nested: { $bytes: "YQ==\n" } },
  { nested: { ...blob, ref: { $link: recordCid } } },
  { nested: { ...blob, size: -1 } },
])("rejects an invalid nested AT Protocol value %j", (wire) => {
  expect(Schema.is(LexiconJson.JsonObject)(wire)).toBe(false);
});
