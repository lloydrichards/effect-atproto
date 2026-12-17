import {
  Array as Arr,
  Data,
  Effect,
  Match,
  Predicate,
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

function sameKind<A>(values: ReadonlyArray<A | undefined>): A | undefined {
  const [first] = values;

  return first !== undefined && Arr.every(values, (value) => value === first)
    ? first
    : undefined;
}

function literalScalar(value: SchemaAST.LiteralValue): Scalar | undefined {
  if (Predicate.isString(value)) return "string";

  if (Predicate.isBoolean(value)) return "boolean";

  if (Predicate.isNumber(value)) return "number";

  return undefined;
}

const scalar: (ast: SchemaAST.AST) => Scalar | undefined =
  Match.type<SchemaAST.AST>().pipe(
    Match.withReturnType<Scalar | undefined>(),
    Match.tags({
      String: () => "string",
      TemplateLiteral: () => "string",
      Boolean: () => "boolean",
      Number: () => "number",
      Literal: ({ literal }) => literalScalar(literal),
      Enum: ({ enums }) =>
        sameKind(
          Arr.map(enums, ([, value]) =>
            Predicate.isNumber(value) ? "number" : "string",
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
    Match.orElse(() => undefined),
  );

function field(ast: SchemaAST.AST): QueryField | undefined {
  if (SchemaAST.isUnion(ast)) {
    const defined = Arr.filter(ast.types, Predicate.not(SchemaAST.isUndefined));

    if (defined.length === 1 && defined[0] !== undefined)
      return field(defined[0]);
  }

  if (SchemaAST.isArrays(ast)) {
    const kind = sameKind(Arr.map([...ast.elements, ...ast.rest], scalar));

    return kind === undefined ? undefined : { scalar: kind, array: true };
  }

  const kind = scalar(ast);

  return kind === undefined ? undefined : { scalar: kind, array: false };
}

function fromString(
  kind: Scalar,
  value: string,
): string | number | boolean | undefined {
  switch (kind) {
    case "string":
      return value;
    case "boolean":
      if (value === "true") return true;

      if (value === "false") return false;

      return undefined;
    case "number": {
      if (!decimalInteger.test(value)) return undefined;
      const number = Number(value);

      if (!Number.isSafeInteger(number)) return undefined;

      return number === 0 ? 0 : number;
    }
  }
}

function readField(field: QueryField, value: string | ReadonlyArray<string>) {
  if (!field.array)
    return Predicate.isString(value)
      ? fromString(field.scalar, value)
      : undefined;

  const decoded = Arr.map(Predicate.isString(value) ? [value] : value, (item) =>
    fromString(field.scalar, item),
  );

  return Arr.some(decoded, (item) => item === undefined) ? undefined : decoded;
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
export const decodeParams = Effect.fnUntraced(function* <S extends Schema.Top>(
  schema: S,
  raw: Readonly<Record<string, string | ReadonlyArray<string>>>,
) {
  // Interpret the schema's encoded leaves before running its validation and transformations.
  const encoded = SchemaAST.toEncoded(schema.ast);

  if (!SchemaAST.isObjects(encoded) || encoded.indexSignatures.length > 0) {
    return yield* new InvalidQueryParams({});
  }

  const values: Array<readonly [string, unknown]> = [];

  for (const property of encoded.propertySignatures) {
    if (!Predicate.isString(property.name))
      return yield* new InvalidQueryParams({});
    const queryField = field(property.type);

    if (!queryField)
      return yield* new InvalidQueryParams({ field: property.name });

    if (!Rec.has(raw, property.name)) continue;
    const rawValue = raw[property.name];

    if (rawValue === undefined) continue;
    const decoded = readField(queryField, rawValue);

    if (decoded === undefined)
      return yield* new InvalidQueryParams({ field: property.name });
    values.push([property.name, decoded]);
  }

  return yield* Schema.decodeEffect(schema)(Rec.fromEntries(values));
});
