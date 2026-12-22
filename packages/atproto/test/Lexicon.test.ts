// https://atproto.com/specs/lexicon — open unions and optional nullable fields.
import { Effect, Equal, Schema } from "effect";
import { expect, it } from "vitest";
import { check, extension } from "./support/properties.js";
import { Lexicon } from "../src/index.js";

const known = "com.example.embed#image";

const embed = Lexicon.openUnion([
  Lexicon.typedObject(known, { alt: Schema.NullOr(Schema.String) }),
  Lexicon.typedObject("com.example.link", { url: Schema.String }),
]);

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
