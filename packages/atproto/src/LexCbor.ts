/**
 * Compose AT Protocol DRISL-CBOR bytes with an Effect Schema using {@link from}.
 */
import {
  Effect,
  Predicate,
  Schema,
  SchemaGetter,
  SchemaIssue,
  SchemaTransformation,
} from "effect";
import { decode, encode, prepareValue } from "./internal/cbor.js";
import { Cid } from "./Syntax.js";
import {
  cidString,
  decodeCid,
  equivalent,
  isClonedLink,
  isLink,
  parseCid,
} from "./internal/cid.js";

/**
 * A native content identifier used for CBOR links and repository blocks.
 */
export interface CidLink {
  readonly version: 0 | 1;
  readonly code: number;
  readonly multihash: { readonly code: number; readonly digest: Uint8Array };
  readonly bytes: Uint8Array;
  equals(other: CidLink): boolean;
  toString(): string;
}

// A guard must only narrow objects that already have link methods. Restore
// structured clones at codec boundaries, where we can return a new value.
const restoreLink = (issue: SchemaIssue.Issue) =>
  isClonedLink(issue.input)
    ? Effect.succeedSome(decodeCid(issue.input.bytes))
    : Effect.fail(issue);

/**
 * Validate a raw or DAG-CBOR CIDv1 link with a SHA-256 digest. Restore the
 * native methods of links copied by `structuredClone`.
 */
export const CidLink: Schema.Codec<CidLink> =
  Schema.declareConstructor<CidLink>()(
    [],
    () => (value, ast, options) => {
      if (isLink(value)) return Effect.succeed(value);

      return Effect.fail(
        new SchemaIssue.InvalidType(
          ast,
          value,
          isClonedLink(value) ? { reportInput: true } : options,
        ),
      );
    },
    { expected: "a CID link", toEquivalence: () => equivalent },
  ).pipe(Schema.catchDecoding(restoreLink), Schema.catchEncoding(restoreLink));

/**
 * Decode a lowercase base32 CID into a native link for CBOR or CAR values.
 * Encoding returns the canonical string derived from the link bytes.
 */
export const CidLinkFromString = Cid.pipe(
  Schema.decodeTo(
    CidLink,
    SchemaTransformation.transform({ decode: parseCid, encode: cidString }),
  ),
);

const invalidValue = (cause: unknown) =>
  new SchemaIssue.InvalidValue({
    message: Predicate.isError(cause) ? cause.message : String(cause),
  });

/**
 * Decode one DRISL-CBOR value before applying `schema`. Encoding runs the
 * schema encoder first, then serializes its wire value as DRISL-CBOR.
 * Invalid binary data, unsupported values, and schema mismatches surface as
 * schema issues. CID links and byte strings retain their native types. Signed
 * 64-bit integers outside the safe number range decode as `bigint`. Encoding
 * still requires integers in JavaScript's safe range.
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
          try: () => decode(bytes),
          catch: invalidValue,
        }),
      ),
      encode: SchemaGetter.transformEffect((value) =>
        prepareValue(value).pipe(
          Effect.mapError((error) => error.issue),
          Effect.flatMap((prepared) =>
            Effect.try({ try: () => encode(prepared), catch: invalidValue }),
          ),
        ),
      ),
    }),
  );
}
