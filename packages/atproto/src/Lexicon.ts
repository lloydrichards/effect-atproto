/**
 * Build record and union schemas with canonical Lexicon `$type` tags.
 * Use {@link typedObject} for members and {@link openUnion} for extensible sets.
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
 * Require a literal discriminator and preserve additional fields in both
 * directions. Use the bare NSID for a main definition. An invalid discriminator
 * or a second `$type` declaration throws when defining the schema.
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
 * Accept future typed objects while requiring known tags to satisfy their
 * member schema. Use {@link typedObject} for members and `Schema.Union` for
 * a closed set. The enclosing JSON or CBOR codec validates wire values.
 */
export function openUnion<const Members extends ReadonlyArray<Member>>(
  members: Members,
) {
  const known = new Set(
    Arr.map(members, (member) => member.schema.fields.$type.literal),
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
