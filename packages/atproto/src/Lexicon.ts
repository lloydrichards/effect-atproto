/**
 * Build Effect schemas for records and unions identified by a Lexicon
 * `$type`. Use {@link typedObject} to declare a variant and
 * {@link openUnion} to support variants that other clients may add.
 *
 * ## Quickstart
 *
 * **Example** (Read a list containing a new kind of embed)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "effect-atproto";
 *
 * const Image = Lexicon.typedObject("com.example.embed#image", {
 *   alt: Schema.String,
 * });
 * const Embeds = Schema.Array(Lexicon.openUnion([Image]));
 * const embeds = Schema.decodeUnknownSync(Embeds)([
 *   { $type: "com.example.embed#image", alt: "Sand dunes" },
 *   { $type: "com.example.embed#audio", duration: 18 },
 * ]);
 *
 * for (const embed of embeds) {
 *   if (Schema.is(Image)(embed)) console.log(embed.alt);
 * }
 * ```
 */

import { invalidDefinition } from "./internal/definition.js";
import { Array as Arr, Schema, String as Text } from "effect";
import { Nsid } from "./Syntax.js";

const isNsid = Schema.is(Nsid);

function validTag(tag: string) {
  const [nsid, fragment, extra] = Text.split(tag, "#");

  return (
    isNsid(nsid) &&
    extra === undefined &&
    (fragment === undefined ||
      (fragment !== "main" && /^[A-Za-z][A-Za-z0-9_]*$/.test(fragment)))
  );
}

const extensions = Schema.Record(Schema.String, Schema.Unknown);

/**
 * Require a literal `$type` and preserve additional fields during decoding
 * and encoding. Use the bare NSID for a main definition or append a
 * fragment such as `#image` for a named definition.
 *
 * **Gotchas**
 *
 * The constructor throws if the discriminator is invalid, if it ends
 * in `#main` or if `fields` declares its own `$type`. Pass the tag once
 * as the first argument.
 *
 * **Example** (Keep an extension when editing a known field)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "effect-atproto";
 *
 * const Link = Lexicon.typedObject("com.example.link", { url: Schema.String });
 * const link = Schema.decodeUnknownSync(Link)({
 *   $type: "com.example.link",
 *   url: "https://example.com",
 *   title: "News",
 * });
 * const edited = Schema.encodeSync(Link)({ ...link, url: "https://example.org" });
 * console.log(edited["title"]); // News
 * ```
 */
export function typedObject<
  const Tag extends string,
  const Fields extends Schema.Struct.Fields,
>(tag: Tag, fields: Fields) {
  if (!validTag(tag) || "$type" in fields)
    return invalidDefinition("Expected one canonical Lexicon $type.");

  return Schema.StructWithRest(
    Schema.Struct({ ...fields, $type: Schema.Literal(tag) }),
    [extensions],
  );
}

type Member = Schema.Top & {
  readonly schema: {
    readonly fields: { readonly $type: Schema.Literal<string> };
  };
};

/**
 * Accept future typed objects while requiring known tags to satisfy
 * their member schemas. Use {@link typedObject} for the members and
 * `Schema.Union` when you want to reject unknown tags.
 *
 * **Details**
 *
 * An unknown tag must still be a valid Lexicon discriminator. Its fields
 * are preserved for the enclosing JSON or CBOR codec to validate.
 * Duplicate tags throw when constructing the union.
 *
 * **Example** (Distinguish a new variant from a malformed known one)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Lexicon } from "effect-atproto";
 *
 * const Embed = Lexicon.openUnion([
 *   Lexicon.typedObject("com.example.embed#image", { alt: Schema.String }),
 * ]);
 * const accepts = Schema.is(Embed);
 * console.log(accepts({ $type: "com.example.embed#video" })); // true
 * console.log(accepts({ $type: "com.example.embed#image" })); // false
 * ```
 */
export function openUnion<const Members extends ReadonlyArray<Member>>(
  members: Members,
) {
  const known = new Set(
    Arr.map(members, ({ schema }) => schema.fields.$type.literal),
  );

  if (known.size !== members.length)
    return invalidDefinition("Duplicate Lexicon union tag.");

  const future = Schema.StructWithRest(
    Schema.Struct({
      $type: Schema.String.check(
        Schema.makeFilter((tag) => validTag(tag) && !known.has(tag), {
          description: "a future Lexicon variant",
        }),
      ),
    }),
    [extensions],
  );

  return Schema.Union([...members, future]);
}
