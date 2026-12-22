/**
 * Define a repository record once with {@link make}. Use its record schema for
 * projections and pass the definition to Repo.collection for XRPC operations.
 */
import { invalidDefinition } from "./internal/definition.js";
import { Schema } from "effect";
import { typedObject } from "./Lexicon.js";
import { Tid } from "./Tid.js";
import { Nsid, RecordKey } from "./Syntax.js";

/**
 * Bind a collection NSID to a key rule and a record with a required `$type`.
 * Extra fields survive decoding and encoding so edits can retain extensions.
 * The JSON or CBOR transport validates the surrounding AT data model.
 *
 * **Details**
 *
 * Use `Tid.Tid`, `Syntax.Nsid`, `Syntax.RecordKey` or a literal such as
 * `Schema.Literal("self")`. All keys must also satisfy repository key syntax.
 * Only the built-in TID and unrestricted rules allow PDS-generated keys.
 * Invalid NSIDs and attempts to redefine `$type` throw at definition time.
 *
 * **Example** (Define a singleton profile)
 *
 * ```ts
 * import { Collection, Repo } from "effect-atproto";
 * import { Schema } from "effect";
 *
 * const profile = Collection.make("app.bsky.actor.profile", {
 *   key: Schema.Literal("self"),
 *   fields: { displayName: Schema.optionalKey(Schema.String) },
 * });
 * const { getRecord } = Repo.collection(profile);
 * ```
 */
export function make<
  const Id extends string,
  Key extends Schema.Codec<string, string>,
  const Fields extends Schema.Struct.Fields,
>(nsid: Id, options: { readonly key: Key; readonly fields: Fields }) {
  if (!Schema.is(Nsid)(nsid))
    return invalidDefinition("Invalid collection NSID.");

  return {
    nsid,
    allowGeneratedKey:
      options.key === Tid ||
      options.key === RecordKey ||
      options.key === Schema.String,
    key: RecordKey.pipe(Schema.decodeTo(options.key)),
    record: typedObject(nsid, options.fields),
  } as const;
}
