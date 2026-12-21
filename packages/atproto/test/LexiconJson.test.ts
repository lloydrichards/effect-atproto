import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { LexiconJson } from "../src/index.js";
import valid from "./fixtures/data-model-valid.json" with { type: "json" };
import invalid from "./fixtures/data-model-invalid.json" with { type: "json" };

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

it.each(valid)("accepts the official JSON case $note", ({ json }) => {
  expect(Schema.is(LexiconJson.JsonObject)(json)).toBe(true);
});

it.each(invalid)("rejects the official JSON case $note", ({ json }) => {
  expect(Schema.is(LexiconJson.JsonObject)(json)).toBe(false);
});
