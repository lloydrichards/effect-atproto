// https://atproto.com/specs/nsid and https://atproto.com/specs/at-uri-scheme
// The official syntax cases and documented exceptions run in test/interop.
import { Effect, Schema, String as Text } from "effect";
import { expect, it } from "vitest";
import { LexCbor, Syntax } from "../src/index.js";
import { block, check, identify } from "./support/properties.js";

// https://atproto.com/specs/did and https://atproto.com/specs/handle
it("validates identifier syntax independently of resolution policy", () => {
  const isHandle = Schema.is(Syntax.Handle);
  const isDid = Schema.is(Syntax.Did);

  expect(isHandle("Alice.test")).toBe(true);
  expect(isHandle("bad-.example.com")).toBe(false);
  expect(isDid("did:other:::identity")).toBe(true);
  expect(isDid("did:other:identity:")).toBe(false);
  expect(isDid("did:other:identity#key")).toBe(false);
});

it("preserves canonical raw and DAG-CBOR CID strings", () =>
  check(block, (input) =>
    Effect.gen(function* () {
      const cid = yield* identify(input);
      const value = yield* Schema.decodeEffect(Syntax.Cid)(cid.toString());

      const decoded = yield* Schema.decodeEffect(LexCbor.CidLinkFromString)(
        value,
      );

      const encoded = yield* Schema.encodeEffect(LexCbor.CidLinkFromString)(
        cid,
      );

      return (
        decoded.equals(cid) &&
        encoded === value &&
        !Schema.is(Syntax.Cid)(Text.slice(value, 0, -1) + "b")
      );
    }),
  ).pipe(Effect.runPromise));

it("limits the NSID authority independently of its final name", () =>
  check(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 59 })),
    (width) => {
      const label = Text.repeat("a", 63);
      const authority = `${label}.${label}.${label}.${Text.repeat("b", width)}.${Text.repeat("c", 60 - width)}`;
      const accepts = Schema.is(Syntax.Nsid);

      return Effect.succeed(
        accepts(`${authority}.${label}`) && !accepts(`${authority}x.a`),
      );
    },
  ).pipe(Effect.runPromise));

it("preserves timezone offsets and submillisecond precision on the wire", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const wire = "2024-02-29T23:59:59.9876543210-07:00";
      const timestamp = yield* Schema.decodeEffect(Syntax.Datetime)(wire);

      expect(yield* Schema.encodeEffect(Syntax.Datetime)(timestamp)).toBe(wire);
    }),
  ));

it.each([
  "2025-02-29T00:00:00Z",
  "2026-04-31T00:00:00Z",
  "2026-12-01T00:00:00",
  "2026-12-01T00:00:00-00:00",
  "0000-01-01T00:00:00+01:00",
])("rejects malformed or out-of-range time %s", (wire) => {
  expect(Schema.is(Syntax.Datetime)(wire)).toBe(false);
});

it.each(["nested/key", Text.repeat("a", 513)])(
  "rejects invalid record key %j",
  (wire) => {
    expect(Schema.is(Syntax.RecordKey)(wire)).toBe(false);
  },
);

it("validates namespace labels without changing the case of a name", () => {
  expect(
    Schema.decodeResult(Syntax.Nsid)("com.example.readPost"),
  ).toMatchObject({ success: "com.example.readPost" });
  expect(Schema.is(Syntax.Nsid)("com.example.1Post")).toBe(false);
  expect(Schema.is(Syntax.Nsid)("com.-example.post")).toBe(false);
});

it("validates both forms of account identifier", () => {
  const isIdentifier = Schema.is(Syntax.AtIdentifier);

  expect(isIdentifier("User.Example.com")).toBe(true);
  expect(isIdentifier("did:example:account")).toBe(true);
  expect(isIdentifier("at://user.example.com")).toBe(false);
  expect(isIdentifier("@user.example.com")).toBe(false);
});

it.each([
  "at://user.example.com",
  "at://User.example.com",
  "at://user.example.com/Com.example.collection",
  "at://did:web:localhost%3A9001/com.example.someCollection",
  "at://did:web:localhost%3a9001/com.example.collection",
  "at://did:example:MixedCase/com.example.collection/CaseSensitiveKey",
])("preserves the wire spelling of public AT URI %s", (wire) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const value = yield* Schema.decodeEffect(Syntax.AtUri)(wire);

      expect(value).toBe(wire);
    }),
  ),
);

it.each([
  "at://user.example.com/",
  "at://did:web:localhost%ZZ9001",
  "at://did:example:%6",
  "at://user.example.com/com.example.collection/#/field",
  "at://user.example.com/com.example.collection/key?rev=1",
  "at://user.example.com/com.example.collection/..",
  "at://user.example.com//key",
  "at://user.example.com/com.example.collection/key/extra",
])("rejects a malformed public AT URI %s", (wire) => {
  expect(Schema.is(Syntax.AtUri)(wire)).toBe(false);
});

// https://atproto.com/specs/tid
it.each(["k222222222222", "3jzfcijpj2z2a\n"])(
  "rejects malformed TID %j",
  (wire) => expect(Schema.is(Syntax.Tid)(wire)).toBe(false),
);
