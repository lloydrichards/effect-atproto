import {
  Arbitrary,
  Data,
  Effect,
  Result,
  Schema,
  String as Text,
} from "effect";
import { LexCbor } from "../../src/index.js";
import { assert, expect } from "vitest";

export function fixtureValue<A>(result: Result.Result<A, Schema.SchemaError>) {
  if (Result.isFailure(result)) assert.fail(result.failure.message);

  return result.success;
}

export function check<S extends Schema.Constraint, E>(
  schema: S,
  property: (input: S["Type"]) => Effect.Effect<boolean, E>,
  runs = 100,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const result = yield* Arbitrary.checkEffect(
        Arbitrary.schema(schema),
        property,
        {
          runs,
          size: 8,
        },
      );

      expect(result._tag, Arbitrary.formatCheckFailure(result)).toBe("Passed");
    }),
  );
}

export const text = Schema.String.check(Schema.makeFilter(Text.isWellFormed));

// Generate ordinary extension data independently of the codecs being checked.
export const extension = Schema.Struct({
  label: text,
  values: Schema.Array(
    Schema.Union([Schema.Null, Schema.Boolean, Schema.Int, text]),
  ),
  nested: Schema.Array(
    Schema.Struct({ active: Schema.Boolean, notes: Schema.Array(text) }),
  ),
});

export const block = Schema.Struct({
  codec: Schema.Literals([0x55, 0x71]),
  bytes: Schema.Uint8Array,
});

export const parseLink = (value: string) =>
  fixtureValue(Schema.decodeResult(LexCbor.CidLinkFromString)(value));

const decodeLink = Schema.decodeEffect(LexCbor.from(LexCbor.CidLink));

type Block = typeof block.Type;

class FixtureDigestError extends Data.TaggedError("FixtureDigestError")<{
  readonly cause: unknown;
}> {}

export const identify = Effect.fnUntraced(function* ({ codec, bytes }: Block) {
  const digest = yield* Effect.tryPromise({
    try: () => crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    catch: (cause) => new FixtureDigestError({ cause }),
  });

  // Independent tag 42 wire input with a single-byte codec and SHA-256 multihash.
  return yield* decodeLink(
    Uint8Array.of(
      0xd8,
      42,
      0x58,
      37,
      0,
      1,
      codec,
      0x12,
      32,
      ...new Uint8Array(digest),
    ),
  );
});
