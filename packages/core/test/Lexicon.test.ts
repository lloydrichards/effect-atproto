// https://atproto.com/specs/lexicon — open unions and optional nullable fields.
import { Effect, Equal, Schema } from "effect";
import { expect, expectTypeOf, it } from "vitest";
import { check, extension, fixtureValue } from "./support/properties.js";
import { Lexicon, Syntax } from "../src/index.js";

const known = "com.example.embed#image";

const embed = Lexicon.openUnion([
  Lexicon.typedObject(known, { alt: Schema.NullOr(Schema.String) }),
  Lexicon.typedObject("com.example.link", { url: Schema.String }),
]);

it("checks future tags against the receiving union on encode as well as decode", () => {
  expectTypeOf<{ readonly $type: typeof known }>().not.toExtend<
    typeof embed.Type
  >();

  const future = fixtureValue(
    Schema.decodeResult(Lexicon.openUnion([]))({
      $type: known,
    }),
  );

  expect(Schema.encodeResult(embed)(future)._tag).toBe("Failure");
  expect(Schema.decodeResult(embed)({ $type: known })._tag).toBe("Failure");
});

const post = Schema.Struct({
  embeds: Schema.optionalKey(Schema.NullOr(Schema.Array(embed))),
});

it("preserves extensions on known and future union members when editing a known field", () =>
  check(extension, (extra) =>
    Effect.gen(function* () {
      const image = { $type: known, alt: "original", extra };
      const untouched = { $type: known, alt: null, extra: true };
      const link = { $type: "com.example.link", url: "https://example.com" };
      const future = { $type: "com.example.embed#future", data: extra };

      const decoded = yield* Schema.decodeEffect(post)({
        embeds: [image, untouched, link, future],
      });

      const [first, ...rest] = decoded.embeds ?? [];

      if (!first || first.$type !== known) return false;

      const edited = yield* Schema.encodeEffect(post)({
        embeds: [{ ...first, alt: "edited" }, ...rest],
      });

      return Equal.equals(edited, {
        embeds: [{ ...image, alt: "edited" }, untouched, link, future],
      });
    }),
  ).pipe(Effect.runPromise));

it("allows the optional list to be absent or explicitly null", () => {
  expect(Schema.is(post)({})).toBe(true);
  expect(Schema.is(post)({ embeds: null })).toBe(true);
});

it.each([
  {},
  { $type: known },
  { $type: known, alt: 42 },
  { $type: "com.example.link" },
  { $type: "com.example.link#main" },
  { $type: "#image" },
  { $type: 42 },
])(
  "rejects malformed variants instead of treating them as extensions %j",
  (variant) => {
    expect(Schema.decodeUnknownResult(post)({ embeds: [variant] })._tag).toBe(
      "Failure",
    );
  },
);

const define = (key: Parameters<typeof Lexicon.collection>[1]["key"]) =>
  Lexicon.collection("com.example.entry", { key, fields: {} });

it("validates collection definitions and enforces record key syntax alongside the key rule", () => {
  expect(Schema.is(define("tid").key)("3jui7kd2z2y2e")).toBe(true);
  expect(Schema.is(define("tid").key)("self")).toBe(false);
  expect(Schema.is(define(Syntax.Nsid).key)("com.example.entry")).toBe(true);
  expect(Schema.is(define("any").key)("custom:key")).toBe(true);
  expect(Schema.is(define("any").key)("..")).toBe(false);
  expect(Schema.decodeResult(define(Schema.String).key)("..")._tag).toBe(
    "Failure",
  );
  expect(() =>
    Lexicon.collection("invalid", { key: Syntax.RecordKey, fields: {} }),
  ).toThrow();
  expect(() =>
    // @ts-expect-error -- Custom keys require an explicit record key.
    define(Schema.optionalKey(Schema.Literal("self"))),
  ).toThrow("A custom collection key must be required.");
  expect(() =>
    Lexicon.collection("com.example.entry", {
      key: Syntax.RecordKey,
      fields: { $type: Schema.String },
    }),
  ).toThrow();
});

// https://atproto.com/specs/data-model — wire values and Lexicon unknown roots.
// test/interop/fixtures.ts checks the official valid and invalid JSON cases.
it("preserves nested JSON data through decoding and encoding", () =>
  check(extension, (fields) =>
    Effect.gen(function* () {
      const wire = { fields };
      const expected = structuredClone(wire);
      const decoded = yield* Schema.decodeEffect(Lexicon.JsonObject)(wire);

      return Equal.equals(
        yield* Schema.encodeEffect(Lexicon.JsonObject)(decoded),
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

      const value = yield* Schema.decodeEffect(Lexicon.JsonObject)(wire);

      expect(value).toEqual(wire);
      expect(yield* Schema.encodeEffect(Lexicon.JsonObject)(value)).toEqual(
        wire,
      );
    }),
  ));

it.each([null, 1, ["a", "b"], { $link: recordCid }, { $bytes: "AP8" }, blob])(
  "rejects a non-map Lexicon unknown root %j",
  (wire) => {
    expect(Schema.is(Lexicon.JsonObject)(wire)).toBe(false);
    expect(Schema.is(Lexicon.JsonValue)(wire)).toBe(true);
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
  expect(Schema.is(Lexicon.JsonObject)(wire)).toBe(false);
});
