// Media ranges in descriptors follow https://www.rfc-editor.org/rfc/rfc9110#section-12.5.1
import { Schema } from "effect";
import { expect, expectTypeOf, it } from "vitest";
import { XrpcBody } from "../src/index.js";

it("preserves the supplied JSON codec and literal byte media range", () => {
  const json = XrpcBody.json(Schema.FiniteFromString);
  expectTypeOf(json.schema).toEqualTypeOf<typeof Schema.FiniteFromString>();
  expect(Schema.decodeResult(json.schema)("42")).toMatchObject({ success: 42 });
  expectTypeOf(XrpcBody.bytes("image/*").mediaType).toEqualTypeOf<"image/*">();
});

it.each(["image", "*/png", "image/*; charset", "image/png\n"])(
  "rejects an invalid media range %j at definition time",
  (pattern) => {
    expect(() => XrpcBody.bytes(pattern)).toThrow(
      expect.objectContaining({ name: "TypeError" }),
    );
  },
);
