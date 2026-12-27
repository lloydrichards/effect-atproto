// https://atproto.com/specs/at-uri-scheme
import { Effect, Result, Schema } from "effect";
import { expect, expectTypeOf, it } from "vitest";
import { AtUri, Syntax } from "../src/index.js";
import { fixtureValue } from "./support/properties.js";

it("parses only record addresses and keeps all three components intact", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repo = "did:web:example.org%3a8443";
      const collection = "com.example.MyRecord";
      const rkey = "A:key";
      const uri = `at://${repo}/${collection}/${rkey}`;

      const parts = yield* Schema.decodeEffect(AtUri.RecordPartsFromString)(
        uri,
      );

      expect(parts).toEqual({ repo, collection, rkey });
      expect(
        yield* Schema.encodeEffect(AtUri.RecordPartsFromString)(parts),
      ).toBe(uri);
      const parse = Schema.decodeUnknownResult(AtUri.RecordPartsFromString);

      for (const shorter of [`at://${repo}`, `at://${repo}/${collection}`]) {
        expect(Schema.is(Syntax.AtUri)(shorter)).toBe(true);
        expect(parse(shorter)._tag).toBe("Failure");
      }

      expect(parse(uri + "/extra")._tag).toBe("Failure");
      expect(
        parse("at://did:web:example%zz/com.example.record/self")._tag,
      ).toBe("Failure");
      expect(parse("at://alice.example.org/com.example.record/..")._tag).toBe(
        "Failure",
      );
    }),
  ));

it("constructs the same checked record from a path or components", () => {
  const repo = "did:web:example.org%3a8443";
  const collection = "com.example.MyRecord";
  const rkey = "A:key";
  const path = Syntax.RecordPath.make(`${collection}/${rkey}`);
  const uri = fixtureValue(AtUri.record({ repo, path }));
  expect(uri).toBe(`at://${repo}/${path}`);
  expect(fixtureValue(AtUri.record({ repo, collection, rkey }))).toBe(uri);
  expectTypeOf(uri).toEqualTypeOf<AtUri.Record>();
  expectTypeOf<string>().not.toExtend<AtUri.Record>();
  expectTypeOf<typeof AtUri.Record.Encoded>().toEqualTypeOf<string>();
  expectTypeOf<{
    repo: string;
    path: string;
    collection: string;
    rkey: string;
  }>().not.toExtend<Parameters<typeof AtUri.record>[0]>();
});

it("rejects ambiguous, malformed and incomplete record addresses", () => {
  const repo = "alice.example.com";
  const collection = "com.example.note";

  for (const path of [
    "self",
    collection,
    collection + "/",
    collection + "/..",
    collection + "/a/b",
    "/self",
  ]) {
    expect(Schema.is(Syntax.RecordPath)(path)).toBe(false);
    expect(Result.isFailure(AtUri.record({ repo, path }))).toBe(true);
  }

  for (const input of [
    { repo: repo + "/com.other.note", collection, rkey: "self" },
    { repo: "did:web:invalid%zz", collection, rkey: "self" },
    { repo, collection, rkey: "first/second" },
    { repo, collection: collection + "/another", rkey: "self" },
  ])
    expect(Result.isFailure(AtUri.record(input))).toBe(true);
});
