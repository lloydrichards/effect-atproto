// https://atproto.com/specs/lexicon — open unions and optional nullable fields.
import { Effect, Equal, Schema } from "effect";
import { expect, expectTypeOf, it } from "vitest";
import {
  block as payloadBlock,
  check,
  extension,
  fixtureValue,
  identify,
  parseLink,
} from "./support/properties.js";
import { LexCbor, Lexicon, Syntax } from "../src/index.js";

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
  const tagged = Lexicon.nativeTypedObject("com.example.other", {});

  expect(() =>
    // @ts-expect-error -- The tagged codec must match the collection NSID.
    Lexicon.collection("com.example.entry", { key: "tid", tagged }),
  ).toThrow("Expected the collection NSID as $type.");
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

it.each([{ $link: recordCid }, { $bytes: "AQ==" }, blob])(
  "accepts %j as a nested value and requires its native form on encode",
  (value) => {
    const decoded = fixtureValue(
      Schema.decodeResult(Lexicon.NativeObject)({ value }),
    );

    const accepts = Schema.is(Lexicon.NativeObject);
    const encode = Schema.encodeUnknownResult(Lexicon.NativeObject);

    expect(accepts(decoded["value"])).toBe(false);
    expect(accepts(decoded)).toBe(true);
    expect(fixtureValue(encode(decoded))).toEqual({ value });
    expect(encode({ value })._tag).toBe("Failure");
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

it("keeps the CID brand after decoding a plain JSON link", () => {
  const wire = { $link: recordCid };
  const link = fixtureValue(Schema.decodeResult(Lexicon.JsonLink)(wire));

  expectTypeOf(link.$link).toEqualTypeOf<Syntax.Cid>();
  expectTypeOf<typeof Lexicon.NativeLink.Encoded>().toEqualTypeOf<{
    readonly $link: string;
  }>();
  expect(fixtureValue(Schema.encodeResult(Lexicon.JsonLink)(link))).toEqual(
    wire,
  );

  for (const invalid of [{ ...wire, extra: 1 }, { $link: "invalid" }]) {
    expect(Schema.decodeResult(Lexicon.JsonLink)(invalid)._tag).toBe("Failure");
    expect(Schema.decodeResult(Lexicon.NativeLink)(invalid)._tag).toBe(
      "Failure",
    );
  }
});

it("applies the fallback only to future members", () => {
  const member = Lexicon.typedObject(known, { alt: Schema.String });
  const native = Lexicon.openUnion([member], { fallback: Lexicon.NativeValue });
  const json = Lexicon.openUnion([member], { fallback: Lexicon.JsonValue });
  const decode = Schema.decodeResult(native);
  const wire = { alt: "image", extra: { $bytes: "AA==" } };
  const future = { ...wire, $type: "com.example.other" };

  expect(fixtureValue(decode({ ...wire, $type: known }))["extra"]).toEqual(
    wire.extra,
  );
  expect(fixtureValue(decode(future))["extra"]).toEqual(Uint8Array.of(0));
  expect(fixtureValue(Schema.decodeResult(json)(future))).toEqual(future);
  expect(
    Schema.decodeResult(json)({ ...future, extra: { $bytes: "!" } })._tag,
  ).toBe("Failure");
});

const nativeImage = Lexicon.nativeTypedObject(known, {
  bytes: Lexicon.NativeBytes.check(Schema.isMinLength(1)),
  link: Lexicon.NativeLink,
});

const nativeUnion = Lexicon.openUnion([nativeImage], {
  fallback: Lexicon.NativeValue,
});

it("preserves native extension data on known and future members when editing bytes", () =>
  check(
    Schema.Struct({
      $type: Schema.Literals([known, "com.example.future"]),
      extra: extension,
      payload: payloadBlock,
    }),
    ({ $type, extra, payload }) =>
      Effect.gen(function* () {
        const link = yield* identify(payload);
        const $bytes = btoa(String.fromCharCode(...payload.bytes));

        const wire = {
          $type,
          bytes: { $bytes: "AQ==" },
          link: { $link: link.toString() },
          data: [{ extra, bytes: { $bytes } }],
        };

        const decoded = yield* Schema.decodeEffect(nativeUnion)(wire);

        const edited = yield* Schema.encodeEffect(nativeUnion)({
          ...decoded,
          bytes: Uint8Array.of(2),
        });

        return (
          Equal.equals(decoded["link"], link) &&
          Equal.equals(decoded["data"], [{ extra, bytes: payload.bytes }]) &&
          Equal.equals(edited, { ...wire, bytes: { $bytes: "Ag==" } })
        );
      }),
  ).pipe(Effect.runPromise));

it("normalizes unpadded bytes and enforces known member constraints", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const wire = {
        $type: known,
        bytes: { $bytes: "AP8" },
        link: { $link: recordCid },
        extra: [blob, { data: { $bytes: "" } }],
      };

      const value = yield* Schema.decodeUnknownEffect(nativeImage)(wire);

      expectTypeOf(value.bytes).toEqualTypeOf<Uint8Array>();
      expect(value.bytes).toEqual(Uint8Array.of(0, 255));
      expect(value.link.toString()).toBe(recordCid);
      expect(Schema.is(Schema.toType(nativeUnion))(value)).toBe(true);
      expect(value["extra"]).toEqual([
        { ...blob, ref: parseLink(rawCid) },
        { data: new Uint8Array() },
      ]);
      expect(yield* Schema.encodeEffect(nativeUnion)(value)).toEqual({
        ...wire,
        bytes: { $bytes: "AP8=" },
      });

      const empty = { ...value, bytes: new Uint8Array() };

      expect(Schema.is(nativeUnion)(empty)).toBe(false);
      expect(Schema.encodeResult(nativeUnion)(empty)._tag).toBe("Failure");
      expect(
        Schema.decodeResult(nativeUnion)({ ...wire, bytes: { $bytes: "" } })
          ._tag,
      ).toBe("Failure");
    }),
  ));

it("enforces raw links and blob limits on both sides of a native codec", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const file = Lexicon.nativeBlob({ accept: ["image/*"], maxSize: 6 });
      const decoded = yield* Schema.decodeUnknownEffect(file)(blob);

      const link = yield* Schema.decodeEffect(Lexicon.NativeLink)({
        $link: recordCid,
      });

      expect(decoded.ref.toString()).toBe(rawCid);
      expect(yield* Schema.encodeEffect(file)(decoded)).toEqual(blob);

      for (const changed of [
        { size: 7 },
        { mimeType: "text/plain" },
        { extra: true },
      ]) {
        expect(
          Schema.decodeUnknownResult(file)({ ...blob, ...changed })._tag,
        ).toBe("Failure");
        expect(Schema.is(file)({ ...decoded, ...changed })).toBe(false);
        expect(
          Schema.encodeUnknownResult(file)({ ...decoded, ...changed })._tag,
        ).toBe("Failure");
      }

      const disguised = Object.assign(new ArrayBuffer(0), decoded);
      expect(Schema.is(file)(disguised)).toBe(false);
      expect(
        Schema.encodeUnknownResult(Lexicon.NativeValue)(disguised)._tag,
      ).toBe("Failure");
      expect(Schema.is(file)({ ...decoded, ref: link })).toBe(false);
      expect(Schema.encodeResult(file)({ ...decoded, ref: link })._tag).toBe(
        "Failure",
      );
    }),
  ));

it.each([
  { $link: "invalid" },
  { $link: recordCid, extra: true },
  { $bytes: "AQ", extra: true },
  { $bytes: "A" },
  { ...blob, ref: { $link: recordCid } },
  { ...blob, extra: true },
])("rejects malformed wire extensions on decode %j", (value) => {
  expect(Schema.decodeResult(Lexicon.NativeObject)({ value })._tag).toBe(
    "Failure",
  );
});

it.each([{ $type: "" }, { nested: 1.5 }])(
  "rejects invalid extension data in both directions %j",
  (value) => {
    expect(Schema.decodeResult(Lexicon.NativeObject)({ value })._tag).toBe(
      "Failure",
    );
    expect(
      Schema.encodeUnknownResult(Lexicon.NativeObject)({ value })._tag,
    ).toBe("Failure");
  },
);

// https://atproto.com/specs/data-model and https://atproto.com/specs/lexicon
it.each([
  { bad: "\ud800" },
  { nested: [{ ["\udc00"]: true }] },
  { nested: { "": "empty key" } },
  { list: [{ $type: "com.example.tag#main" }] },
  { $type: "test.synthetic" },
  { ...blob, mimeType: "image" },
  { ...blob, mimeType: "image/*" },
])("rejects invalid data in JSON and native extensions %j", (wire) => {
  expect(Schema.is(Lexicon.JsonValue)(wire)).toBe(false);
  expect(Schema.decodeResult(Lexicon.NativeValue)(wire)._tag).toBe("Failure");
});

it("distinguishes future wire fragments from malformed tags and known members", () => {
  const accepts = Schema.is(
    Lexicon.openUnion(
      [
        Lexicon.nativeTypedObject("com.example.embed#item-1", {
          count: Schema.Int,
        }),
      ],
      { fallback: Lexicon.NativeValue },
    ),
  );

  expect(accepts({ $type: "com.example.embed#item-2" })).toBe(true);
  expect(accepts({ $type: "com.example.embed#item-1" })).toBe(false);
  expect(accepts({ $type: "com.example.embed#main" })).toBe(false);
  expect(accepts({ $type: "test.synthetic" })).toBe(false);
});

it("requires field types to agree with the extra values", () => {
  const fields = { data: Lexicon.NativeBytes };
  // @ts-expect-error -- Uint8Array cannot satisfy a JSON index signature.
  Lexicon.object(fields, Lexicon.JsonValue);
  // @ts-expect-error -- A Date is outside the native value domain.
  Lexicon.nativeTypedObject(known, { created: Schema.DateFromString });
  const message = Lexicon.object(fields, Lexicon.NativeValue);
  const value: typeof message.Type = { data: Uint8Array.of(0) };
  expect(fixtureValue(Schema.encodeResult(message)(value))).toEqual({
    data: { $bytes: "AA==" },
  });
});

it("checks the original container on decode, guard and encode", () => {
  const body = Lexicon.object(
    { title: Schema.optionalKey(Schema.String) },
    Lexicon.NativeValue,
  );

  const bytes = Uint8Array.of(42);

  expect(Schema.decodeUnknownResult(body)(bytes)._tag).toBe("Failure");
  expect(Schema.is(body)(bytes)).toBe(false);
  expect(Schema.encodeUnknownResult(body)(bytes)._tag).toBe("Failure");

  const sparse: Array<number> = [];

  sparse.length = 1;

  expect(Schema.is(Lexicon.NativeValue)(sparse)).toBe(false);
  expect(Schema.encodeUnknownResult(Lexicon.NativeValue)(sparse)._tag).toBe(
    "Failure",
  );
});

it("accepts up to 256 nested JSON containers", () => {
  let data: Schema.Json = 0;

  for (let i = 0; i < 256; i++) data = { child: data };

  expect(Schema.is(Lexicon.JsonValue)(data)).toBe(true);
  expect(Schema.is(Lexicon.JsonValue)({ child: data })).toBe(false);
});

it("returns a schema failure for excessively deep extensions", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let data: Schema.Json = 0;

      for (let i = 0; i < 5000; i++) data = { child: data };

      const failed = yield* Effect.flip(
        Schema.decodeEffect(Lexicon.NativeValue)(data),
      );

      expect(Schema.isSchemaError(failed)).toBe(true);
      expect(Schema.is(Lexicon.NativeValue)(data)).toBe(false);
    }),
  ));

it("uses distinct JSON and native CBOR encodings for the same fields", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const record = Lexicon.nativeTypedObject("com.example.note", {
        file: Lexicon.NativeLink,
        signature: Lexicon.NativeBytes,
      });

      const value = yield* Schema.decodeEffect(record)({
        $type: "com.example.note",
        file: { $link: rawCid },
        signature: { $bytes: "AP8=" },
        extra: [{ $bytes: "AQ==" }],
      });

      const block = LexCbor.from(Schema.toType(record));
      const encoded = yield* Schema.encodeEffect(block)(value);

      const raw = yield* Schema.decodeEffect(
        LexCbor.from(
          Schema.Struct({
            file: LexCbor.CidLink,
            signature: Schema.Uint8Array,
            extra: Schema.Array(Schema.Uint8Array),
          }),
        ),
      )(encoded);

      expect(raw.file.toString()).toBe(rawCid);
      expect(raw.signature).toEqual(Uint8Array.of(0, 255));
      expect(raw.extra).toEqual([Uint8Array.of(1)]);
    }),
  ));
