import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { Lexicon, Repo } from "../src/index.js";

const known = "com.example.embed#image";

const embed = Lexicon.openUnion([
  Lexicon.typedObject(known, { alt: Schema.NullOr(Schema.String) }),
  Lexicon.typedObject("com.example.link", { url: Schema.String }),
]);

const post = Schema.Struct({
  embeds: Schema.optionalKey(Schema.NullOr(Schema.Array(embed))),
});

it("keeps future union members and extensions on known members through edits", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const wire = {
        embeds: [
          { $type: known, alt: null, extra: true },
          { $type: "com.example.link", url: "https://example.com" },
          { $type: "com.example.embed#future", data: { n: 1 } },
        ],
      };

      const decoded = yield* Schema.decodeEffect(post)(wire);
      expect(yield* Schema.encodeEffect(post)(decoded)).toEqual(wire);
      expect(Schema.is(post)({})).toBe(true);
      expect(Schema.is(post)({ embeds: null })).toBe(true);
    }),
  ));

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

it("enforces the generated closed unions in batch requests and responses", () => {
  const request = Schema.decodeUnknownResult(Repo.applyWrites.input.schema);
  const response = Schema.decodeUnknownResult(Repo.applyWrites.output.schema);
  const repo = "user.example.com";
  const collection = "com.example.entry";

  const remove = {
    $type: "com.atproto.repo.applyWrites#delete",
    collection,
    rkey: "item",
  };

  const create = {
    $type: "com.atproto.repo.applyWrites#create",
    collection,
    value: { $type: collection },
  };

  expect(request({ repo, writes: [create, remove] })._tag).toBe("Success");
  expect(
    request({ repo, writes: [{ ...remove, $type: "com.example.future" }] })
      ._tag,
  ).toBe("Failure");
  expect(request({ repo, writes: [{ ...remove, rkey: ".." }] })._tag).toBe(
    "Failure",
  );
  expect(
    response({
      results: [{ $type: "com.atproto.repo.applyWrites#deleteResult" }],
    })._tag,
  ).toBe("Success");
  expect(
    response({
      results: [{ $type: "com.atproto.repo.applyWrites#createResult" }],
    })._tag,
  ).toBe("Failure");
  expect(response({ results: [{ $type: "com.example.future" }] })._tag).toBe(
    "Failure",
  );
});
