/**
 * Compose AT Protocol DRISL-CBOR bytes with an Effect Schema using {@link from}.
 */
import { decode, encode } from "@atproto/lex-cbor";
import { isCid, isLexValue, type Cid } from "@atproto/lex-data";
import { Effect, Predicate, Schema, SchemaGetter, SchemaIssue } from "effect";

/**
 * Validates the CID object produced by decoding a CBOR link.
 */
export const CidLink = Schema.declare((value): value is Cid => isCid(value), {
  expected: "a CID link",
});

/**
 * A content identifier carried by {@link CidLink}.
 */
export type CidLink = typeof CidLink.Type;

const invalidValue = (cause: unknown) =>
  new SchemaIssue.InvalidValue({
    message: Predicate.isError(cause) ? cause.message : String(cause),
  });

/**
 * Decode one DRISL-CBOR value before applying `schema`. Encoding runs the
 * schema encoder first, then serializes its wire value as DRISL-CBOR.
 * Invalid binary data, unsupported values, and schema mismatches surface as
 * schema issues. CID links and byte strings retain their native types. This
 * draft supports integers in JavaScript's safe range.
 *
 * **Example** (Read a record block)
 *
 * ```ts
 * import { LexCbor } from "effect-atproto";
 * import { Schema } from "effect";
 *
 * const RecordBlock = LexCbor.from(Schema.Struct({ text: Schema.String }));
 * const bytes = Schema.encodeSync(RecordBlock)({ text: "Hello" });
 * const record = Schema.decodeSync(RecordBlock)(bytes);
 * ```
 */
export function from<S extends Schema.Constraint>(
  schema: S,
): Schema.decodeTo<S, Schema.Uint8Array> {
  return Schema.Uint8Array.pipe(
    Schema.decodeTo(schema, {
      decode: SchemaGetter.transformEffect((bytes: Uint8Array) =>
        Effect.try({
          try: () => {
            const value = decode(bytes);

            if (!isLexValue(value))
              throw new TypeError("Expected an AT Protocol data value.");

            return value;
          },
          catch: invalidValue,
        }),
      ),
      encode: SchemaGetter.transformEffect((value) =>
        Effect.try({
          try: () => {
            if (!isLexValue(value))
              throw new TypeError("Expected an AT Protocol data value.");

            return encode(value);
          },
          catch: invalidValue,
        }),
      ),
    }),
  );
}
