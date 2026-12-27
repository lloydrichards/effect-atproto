/**
 * Encode and decode AT Protocol DRISL-CBOR blocks with Effect Schema.
 * {@link from} turns a schema into a codec for bytes. Use {@link CidLink}
 * for native links in a block and {@link CidLinkFromString} to convert
 * between links and CID strings.
 *
 * ## Quickstart
 *
 * **Example** (Encode a reference to a record and read its CID back)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { LexCbor } from "@effect-atproto/core";
 *
 * const Reference = LexCbor.from(Schema.Struct({ ref: LexCbor.CidLink }));
 * const ref = Schema.decodeSync(LexCbor.CidLinkFromString)(
 *   "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
 * );
 * const bytes = Schema.encodeSync(Reference)({ ref });
 * const decoded = Schema.decodeSync(Reference)(bytes);
 * console.log(decoded.ref.equals(ref)); // true
 * ```
 */

import { Effect, Schema, SchemaGetter, SchemaIssue } from "effect";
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
 * Structural input for native links from other libraries. Decode with
 * {@link CidLink} to check the codec, digest and link methods.
 */
export interface CidLinkInput {
  readonly version: 0 | 1;
  readonly code: number;
  readonly multihash: { readonly code: number; readonly digest: Uint8Array };
  readonly bytes: Uint8Array;
  equals(other: CidLinkInput): boolean;
  toString(): string;
}

/**
 * A CIDv1 link checked by {@link CidLink}, with raw or DAG-CBOR codec and SHA-256 digest.
 */
export interface CidLink extends CidLinkInput {
  readonly version: 1;
  readonly code: 0x55 | 0x71;
  readonly multihash: { readonly code: 0x12; readonly digest: Uint8Array };
}

// A guard must only narrow objects that already have link methods. Restore
// structured clones at codec boundaries, where we can return a new value.
const restoreLink = (issue: SchemaIssue.Issue) =>
  isClonedLink(issue.input)
    ? Effect.succeed(decodeCid(issue.input.bytes))
    : Effect.fail(issue);

/**
 * Validate a raw or DAG-CBOR CIDv1 link with a SHA-256 digest. This is the
 * link representation used by {@link Car.read} and {@link from}.
 *
 * **Gotchas**
 *
 * A structured clone of a native link loses its methods. Decode the clone
 * to restore them. The `Schema.is` guard only accepts a link that already
 * has the methods.
 *
 * **Example** (Recover a link after copying it between workers)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { LexCbor } from "@effect-atproto/core";
 *
 * const link = Schema.decodeSync(LexCbor.CidLinkFromString)(
 *   "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe",
 * );
 * const copy = structuredClone(link);
 * const restored = Schema.decodeUnknownSync(LexCbor.CidLink)(copy);
 * console.log(restored.equals(link)); // true
 * ```
 */
export const CidLink: Schema.Codec<CidLink, CidLinkInput> =
  Schema.declareConstructor<CidLink, CidLinkInput>()(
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
 * Compare native links by CID bytes across implementations. For hash maps,
 * use canonical CID strings as keys because object hashing can differ.
 */
export const CidLinkEquivalence = Schema.toEquivalence(CidLink);

/**
 * Decode a lowercase base32 CID string into a native {@link CidLink}.
 * Encoding returns the canonical string derived from the link bytes.
 * Use {@link Syntax.Cid} when you want to keep the validated string.
 *
 * **Example** (Read a link from its JSON wire representation)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { LexCbor } from "@effect-atproto/core";
 *
 * const Link = Schema.Struct({ $link: LexCbor.CidLinkFromString });
 * const { $link } = Schema.decodeUnknownSync(Link)({
 *   $link: "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
 * });
 * console.log($link.bytes.length); // 36
 * ```
 */
export const CidLinkFromString = Cid.pipe(
  Schema.decodeTo(CidLink, {
    decode: SchemaGetter.transformEffect((value: string) =>
      Effect.fromOption(
        parseCid(value),
        () => new SchemaIssue.InvalidValue({ message: "Expected a DASL CID." }),
      ),
    ),
    encode: SchemaGetter.transform((link: CidLinkInput) =>
      Cid.make(cidString(link)),
    ),
  }),
);

/**
 * Decode one DRISL-CBOR value before applying `schema`. Encoding runs the
 * schema encoder first, then serializes its wire value as DRISL-CBOR.
 *
 * **Details**
 *
 * CID links and byte strings retain their native types. Invalid bytes,
 * trailing values, unsupported inputs and schema mismatches surface as
 * schema issues.
 *
 * **Gotchas**
 *
 * Signed 64-bit integers outside the safe JavaScript number range decode
 * as `bigint`. Encoding requires integers in the safe number range, so a
 * large integer can decode successfully and fail to encode.
 *
 * **Example** (Read a record block)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { LexCbor } from "@effect-atproto/core";
 *
 * const RecordBlock = LexCbor.from(Schema.Struct({ text: Schema.String }));
 * const bytes = Schema.encodeSync(RecordBlock)({ text: "Hello" });
 * const record = Schema.decodeSync(RecordBlock)(bytes);
 * console.log(record.text); // Hello
 * ```
 */
export function from<S extends Schema.Constraint>(
  schema: S,
): Schema.decodeTo<S, Schema.Uint8Array> {
  return Schema.Uint8Array.pipe(
    Schema.decodeTo(schema, {
      decode: SchemaGetter.transformEffect(decode),
      encode: SchemaGetter.transformEffect((value) =>
        prepareValue(value).pipe(
          Effect.mapError((error) => error.issue),
          Effect.flatMap((prepared) => encode(prepared)),
        ),
      ),
    }),
  );
}
