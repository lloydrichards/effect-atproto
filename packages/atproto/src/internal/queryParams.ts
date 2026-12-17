import {
  Array as Arr,
  Data,
  Effect,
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
type Field = { readonly scalar: Scalar; readonly array: boolean };

function sameKind<A>(values: ReadonlyArray<A | undefined>): A | undefined {
  const [first] = values;
  return first !== undefined && Arr.every(values, (value) => value === first)
    ? first
    : undefined;
}

function scalar(ast: SchemaAST.AST): Scalar | undefined {
  switch (ast._tag) {
    case "String":
    case "TemplateLiteral":
      return "string";
    case "Boolean":
      return "boolean";
    case "Number":
      return "number";
    case "Literal": {
      const kind = typeof ast.literal;
      if (kind === "number" || kind === "boolean" || kind === "string")
        return kind;
      return undefined;
    }
    case "Enum":
      return sameKind(
        Arr.map(ast.enums, ([, value]) =>
          typeof value === "number" ? "number" : "string",
        ),
      );
    case "Union":
      return sameKind(
        Arr.map(
          Arr.filter(ast.types, (type) => type._tag !== "Undefined"),
          scalar,
        ),
      );
    default:
      return undefined;
  }
}

function field(ast: SchemaAST.AST): Field | undefined {
  if (ast._tag === "Union") {
    const defined = Arr.filter(ast.types, (type) => type._tag !== "Undefined");
    if (defined.length === 1 && defined[0] !== undefined)
      return field(defined[0]);
  }
  if (ast._tag === "Arrays") {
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

function readField(shape: Field, value: string | ReadonlyArray<string>) {
  if (!shape.array)
    return typeof value === "string"
      ? fromString(shape.scalar, value)
      : undefined;
  const decoded = Arr.map(typeof value === "string" ? [value] : value, (item) =>
    fromString(shape.scalar, item),
  );
  return Arr.some(decoded, (item) => item === undefined) ? undefined : decoded;
}

export const encodeParams = Effect.fnUntraced(function* <S extends Schema.Top>(
  schema: S,
  input: unknown,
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

export const decodeParams = Effect.fnUntraced(function* <S extends Schema.Top>(
  schema: S,
  raw: Readonly<Record<string, string | ReadonlyArray<string>>>,
) {
  // Interpret the schema's encoded leaves before running its validation and transformations.
  const encoded = SchemaAST.toEncoded(schema.ast);
  if (encoded._tag !== "Objects" || encoded.indexSignatures.length > 0) {
    return yield* new InvalidQueryParams({});
  }
  const values: Array<readonly [string, unknown]> = [];
  for (const property of encoded.propertySignatures) {
    if (typeof property.name !== "string")
      return yield* new InvalidQueryParams({});
    const shape = field(property.type);
    if (!shape) return yield* new InvalidQueryParams({ field: property.name });
    if (!Rec.has(raw, property.name)) continue;
    const rawValue = raw[property.name];
    if (rawValue === undefined) continue;
    const decoded = readField(shape, rawValue);
    if (decoded === undefined)
      return yield* new InvalidQueryParams({ field: property.name });
    values.push([property.name, decoded]);
  }
  return yield* Schema.decodeEffect(schema)(Rec.fromEntries(values));
});
