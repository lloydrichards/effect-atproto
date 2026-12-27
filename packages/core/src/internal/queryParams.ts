import {
  Array as Arr,
  Data,
  Effect,
  Match,
  Predicate,
  Option,
  Record as Rec,
  Schema,
  SchemaAST,
} from "effect";

const wireScalar = Schema.Union([Schema.String, Schema.Boolean, Schema.Int]);

const wireParams = Schema.Record(
  Schema.String,
  Schema.Union([
    wireScalar,
    Schema.NonEmptyArray(wireScalar),
    Schema.Undefined,
  ]),
);

const isWireParams = Schema.is(wireParams);
const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown));
const decimalInteger = /^-?[0-9]+$/;

class InvalidQueryParams extends Data.TaggedError("InvalidQueryParams")<{
  readonly field?: string;
}> {}

type Scalar = "string" | "boolean" | "number";

type QueryField = { readonly scalar: Scalar; readonly array: boolean };

function sameKind(
  values: ReadonlyArray<Option.Option<Scalar>>,
): Option.Option<Scalar> {
  const [first] = values;

  return first &&
    Option.isSome(first) &&
    Arr.every(values, Option.contains(first.value))
    ? first
    : Option.none();
}

function literalScalar(value: SchemaAST.LiteralValue): Option.Option<Scalar> {
  if (Predicate.isString(value)) return Option.some("string");

  if (Predicate.isBoolean(value)) return Option.some("boolean");

  if (Predicate.isNumber(value)) return Option.some("number");

  return Option.none();
}

const scalar: (ast: SchemaAST.AST) => Option.Option<Scalar> =
  Match.type<SchemaAST.AST>().pipe(
    Match.withReturnType<Option.Option<Scalar>>(),
    Match.tags({
      String: () => Option.some("string"),
      TemplateLiteral: () => Option.some("string"),
      Boolean: () => Option.some("boolean"),
      Number: () => Option.some("number"),
      Literal: ({ literal }) => literalScalar(literal),
      Enum: ({ enums }) =>
        sameKind(
          Arr.map(enums, ([, value]) =>
            Option.some(Predicate.isNumber(value) ? "number" : "string"),
          ),
        ),
      Union: ({ types }) =>
        sameKind(
          Arr.map(
            Arr.filter(types, Predicate.not(SchemaAST.isUndefined)),
            (type) => scalar(type),
          ),
        ),
    }),
    Match.orElse(() => Option.none()),
  );

function field(ast: SchemaAST.AST): Option.Option<QueryField> {
  if (SchemaAST.isUnion(ast)) {
    const defined = Arr.filter(ast.types, Predicate.not(SchemaAST.isUndefined));

    if (defined.length === 1 && defined[0] !== undefined)
      return field(defined[0]);
  }

  const array = SchemaAST.isArrays(ast);

  const kind = array
    ? sameKind(Arr.map([...ast.elements, ...ast.rest], scalar))
    : scalar(ast);

  return Option.map(kind, (value) => ({ scalar: value, array }));
}

function fromString(
  kind: Scalar,
  value: string,
): Option.Option<string | number | boolean> {
  if (kind === "string") return Option.some(value);

  if (kind === "boolean") {
    if (value === "true") return Option.some(true);

    if (value === "false") return Option.some(false);

    return Option.none();
  }

  if (!decimalInteger.test(value)) return Option.none();
  const number = Number(value);

  if (!Number.isSafeInteger(number)) return Option.none();

  return Option.some(number === 0 ? 0 : number);
}

function readField(
  descriptor: QueryField,
  value: string | ReadonlyArray<string>,
): Option.Option<
  typeof wireScalar.Type | ReadonlyArray<typeof wireScalar.Type>
> {
  if (!descriptor.array)
    return Predicate.isString(value)
      ? fromString(descriptor.scalar, value)
      : Option.none();

  const decoded = Arr.map(Predicate.isString(value) ? [value] : value, (item) =>
    fromString(descriptor.scalar, item),
  );

  return Option.all(decoded);
}

/** @internal */
export const encodeParams = Effect.fnUntraced(function* <S extends Schema.Top>(
  schema: S,
  input: NoInfer<S["~type.make.in"]>,
) {
  if (
    isRecord(input) &&
    Arr.some(
      Rec.values(input),
      (value) => Arr.isArray(value) && value.length === 0,
    )
  ) {
    return yield* new InvalidQueryParams({});
  }

  const values = yield* schema.makeEffect(input);
  const encoded = yield* Schema.encodeEffect(schema)(values);

  if (!isWireParams(encoded)) return yield* new InvalidQueryParams({});

  return encoded;
});

/** @internal */
export function compileParams<S extends Schema.Top>(schema: S) {
  // Compile the URL fields when binding a route. Unsupported schema shapes
  // are definition errors, while invalid field values are request errors.
  const encoded = SchemaAST.toEncoded(schema.ast);

  if (!SchemaAST.isObjects(encoded) || encoded.indexSignatures.length > 0)
    return undefined;

  const fields: Array<readonly [string, QueryField]> = [];

  for (const property of encoded.propertySignatures) {
    if (!Predicate.isString(property.name)) return undefined;
    const descriptor = field(property.type);

    if (Option.isNone(descriptor)) return undefined;
    fields.push([property.name, descriptor.value]);
  }

  const decode = Schema.decodeEffect(schema);

  return (
    raw: Readonly<Record<string, string | ReadonlyArray<string>>>,
  ): Effect.Effect<
    S["Type"],
    InvalidQueryParams | Schema.SchemaError,
    S["DecodingServices"]
  > => {
    const values: Array<readonly [string, unknown]> = [];

    for (const [name, descriptor] of fields) {
      if (!Rec.has(raw, name)) continue;
      const value = raw[name];

      if (value === undefined) continue;
      const decoded = readField(descriptor, value);

      if (Option.isNone(decoded))
        return Effect.fail(new InvalidQueryParams({ field: name }));
      values.push([name, decoded.value]);
    }

    return decode(Rec.fromEntries(values));
  };
}
