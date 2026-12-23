/**
 * Define a repository collection with a name, a record key rule and a
 * record schema. Use {@link make} to check records locally and pass the
 * same definition to {@link Repo.collection} for typed XRPC operations.
 *
 * ## Quickstart
 *
 * **Example** (Edit a note without dropping fields from a newer client)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Collection, Tid } from "effect-atproto";
 *
 * const notes = Collection.make("com.example.note", {
 *   key: Tid.Tid,
 *   fields: { text: Schema.String },
 * });
 *
 * const note = Schema.decodeUnknownSync(notes.record)({
 *   $type: notes.nsid,
 *   text: "Draft",
 *   color: "blue",
 * });
 * const edited = Schema.encodeSync(notes.record)({ ...note, text: "Ready" });
 * console.log(edited["color"]); // blue
 * ```
 */

import { invalidDefinition } from "./internal/definition.js";
import { Schema } from "effect";
import { typedObject } from "./Lexicon.js";
import { Tid } from "./Tid.js";
import { Nsid, RecordKey } from "./Syntax.js";

/**
 * Bind a collection NSID to a key rule and a record with a required
 * `$type`. The record schema uses {@link Lexicon.typedObject} to preserve
 * extra fields when you decode and encode a record.
 *
 * **Details**
 *
 * The `key` schema checks {@link Syntax.RecordKey} before applying your
 * rule. For {@link Repo.collection}, using {@link Tid.Tid},
 * {@link Syntax.RecordKey} or `Schema.String` directly lets a create
 * request omit `rkey`. Pass an explicit key for other rules, including
 * {@link Syntax.Nsid} and `Schema.Literal("self")`.
 *
 * **Gotchas**
 *
 * An invalid NSID or a `$type` field in `fields` throws when you define the
 * collection. Supply the discriminator as `$type: definition.nsid` on each
 * record. The JSON or CBOR transport validates the surrounding AT data model.
 *
 * **Example** (Define a singleton profile)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Collection, Repo } from "effect-atproto";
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
