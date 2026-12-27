/**
 * Build complete record addresses with {@link record} and read their
 * components with {@link RecordPartsFromString}. For repository and
 * collection addresses use {@link Syntax.AtUri}.
 *
 * ## Quickstart
 *
 * **Example** (Address a profile by its repository path)
 *
 * ```ts
 * import { AtUri } from "@effect-atproto/core";
 *
 * const profile = AtUri.record({
 *   repo: "alice.example.org",
 *   path: "app.bsky.actor.profile/self",
 * });
 * ```
 */

import { Effect, Result, Schema, SchemaGetter, String as Text } from "effect";
import { validEscapes } from "./internal/atUri.js";
import * as Syntax from "./Syntax.js";

const authority = Syntax.AtIdentifier.check(validEscapes);

/**
 * Validate a complete record URI, preserving its original spelling.
 */
export const Record = Syntax.AtUri.check(
  Schema.makeFilter((uri) => Text.split(uri, "/").length === 5, {
    description: "an AT URI with a collection and record key",
  }),
).pipe(Schema.brand("~effect-atproto/core/AtUri/Record"));

/**
 * A complete AT URI checked by {@link Record}.
 */
export type Record = typeof Record.Type;

/**
 * Validate the repository, collection and key of a record address.
 * Use {@link RecordPartsFromString} to parse a complete AT URI.
 */
export const RecordParts = Schema.Struct({
  repo: authority,
  collection: Syntax.Nsid,
  rkey: Syntax.RecordKey,
});

/**
 * The three components decoded by {@link RecordParts}, in their original spelling.
 */
export type RecordParts = typeof RecordParts.Type;

/**
 * Parse a record URI or encode its parts. Repository and collection
 * addresses without a record key are accepted only by {@link Syntax.AtUri}.
 *
 * **Example** (Extract the record key from a profile URI)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { AtUri } from "@effect-atproto/core";
 *
 * const { rkey } = Schema.decodeUnknownSync(AtUri.RecordPartsFromString)(
 *   "at://alice.example.org/app.bsky.actor.profile/self",
 * );
 * ```
 */
export const RecordPartsFromString = Record.pipe(
  Schema.decodeTo(RecordParts, {
    decode: SchemaGetter.transformEffect((uri: Record) => {
      const [repo, collection, rkey] = Text.split(Text.slice(uri, 5), "/");

      return Schema.decodeUnknownEffect(RecordParts)({
        repo,
        collection,
        rkey,
      }).pipe(Effect.mapError((error) => error.issue));
    }),
    encode: SchemaGetter.transform(({ repo, collection, rkey }: RecordParts) =>
      Record.make(`at://${repo}/${collection}/${rkey}`),
    ),
  }),
);

const fromPath = Schema.Struct({
  repo: authority,
  path: Syntax.RecordPath,
});

const decodeRecord = Schema.decodeResult(Record);

/**
 * Build a record address from a repository and either a complete path
 * or separate collection and key. Invalid components return a schema error.
 */
export function record(
  options: { readonly repo: string } & (
    | {
        readonly path: string;
        readonly collection?: never;
        readonly rkey?: never;
      }
    | {
        readonly collection: string;
        readonly rkey: string;
        readonly path?: never;
      }
  ),
): Result.Result<Record, Schema.SchemaError> {
  if ("path" in options)
    return Result.flatMap(
      Schema.decodeUnknownResult(fromPath)(options, {
        onExcessProperty: "error",
      }),
      ({ repo, path }) => decodeRecord(`at://${repo}/${path}`),
    );

  return Result.flatMap(
    Schema.decodeUnknownResult(RecordParts)(options, {
      onExcessProperty: "error",
    }),
    ({ repo, collection, rkey }) =>
      decodeRecord(`at://${repo}/${collection}/${rkey}`),
  );
}
