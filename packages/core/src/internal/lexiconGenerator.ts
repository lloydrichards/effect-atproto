/**
 * Compile local Lexicon v1 documents to ordinary TypeScript XRPC descriptors.
 */
import {
  Array as Arr,
  Data,
  Effect,
  Iterable,
  Record as Rec,
  Formatter,
  Option,
  Predicate,
  Schema,
  String as Text,
} from "effect";
import type {
  Check,
  CheckSite,
  Document,
  GenerateOptions,
  GenerationReason,
  Source,
} from "../LexiconGenerator.js";
import * as Syntax from "../Syntax.js";
import {
  DocumentFields,
  Node,
  Operation,
  RecordNode,
} from "./lexiconDocument.js";

interface Diagnostic {
  readonly location: string;
  readonly reason: GenerationReason;
}

const reasons = Data.taggedEnum<GenerationReason>();

const formats = {
  "at-identifier": ["Syntax.AtIdentifier", Schema.is(Syntax.AtIdentifier)],
  "at-uri": ["Syntax.AtUri", Schema.is(Syntax.AtUri)],
  cid: ["Syntax.Cid", Schema.is(Syntax.Cid)],
  datetime: ["Syntax.Datetime", Schema.is(Syntax.Datetime)],
  did: ["Syntax.Did", Schema.is(Syntax.Did)],
  handle: ["Syntax.Handle", Schema.is(Syntax.Handle)],
  language: ["Syntax.Language", Schema.is(Syntax.Language)],
  nsid: ["Syntax.Nsid", Schema.is(Syntax.Nsid)],
  "record-key": ["Syntax.RecordKey", Schema.is(Syntax.RecordKey)],
  tid: ["Syntax.Tid", Schema.is(Syntax.Tid)],
  uri: ["Syntax.Uri", Schema.is(Syntax.Uri)],
} as const;

const strict = { onExcessProperty: "error" } as const;
const envelope = Schema.Struct(DocumentFields);
const parseText = Schema.decodeEffect(Schema.fromJsonString(envelope));
const parseDocument = Schema.decodeEffect(envelope);
const parseArguments = Schema.decodeEffect(Schema.Array(Schema.Json));
const parseNode = Schema.decodeUnknownEffect(Node);
const parseOperation = Schema.decodeUnknownEffect(Operation);
const isNsid = Schema.is(Syntax.Nsid);

const literal = (value: string | number | boolean) =>
  Formatter.formatJson(value);

function key(name: string) {
  if (name === "__proto__") return `[${literal(name)}]`;

  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : literal(name);
}

interface ReferenceEntry {
  readonly name: string;
  pending: boolean;
  suspended: boolean;
}

interface Context {
  readonly target: Target;
  readonly native: boolean;
  readonly extensions: ReadonlyMap<string, Check>;
  readonly factories: Map<string, string>;
  readonly documents: ReadonlyMap<string, Document>;
  readonly imports: Set<string>;
  readonly references: Map<string, ReferenceEntry>;
  readonly declarations: Array<string>;
}

interface Position {
  readonly document: Document;
  readonly path: ReadonlyArray<string>;
}

const location = ({ document, path }: Position) =>
  `${document.id}#${Arr.join(path, ".")}`;

const failure = (at: Position, detail: string, cause?: Schema.SchemaError) =>
  Effect.fail({
    location: location(at),
    reason:
      cause === undefined
        ? reasons.UnsupportedDefinition({ detail })
        : reasons.InvalidDefinition({ detail, cause }),
  });

const child = (at: Position, name: string): Position => ({
  ...at,
  path: [...at.path, name],
});

const checked = (schema: string, checks: ReadonlyArray<string>) =>
  checks.length === 0 ? schema : `${schema}.check(${Arr.join(checks, ", ")})`;

function numericBounds(minimum?: number, maximum?: number) {
  const checks: Array<string> = [];

  if (minimum !== undefined)
    checks.push(`Schema.isGreaterThanOrEqualTo(${minimum})`);

  if (maximum !== undefined)
    checks.push(`Schema.isLessThanOrEqualTo(${maximum})`);

  return checks;
}

function lengthBounds(minimum?: number, maximum?: number) {
  const checks: Array<string> = [];

  if (minimum !== undefined) checks.push(`Schema.isMinLength(${minimum})`);

  if (maximum !== undefined) checks.push(`Schema.isMaxLength(${maximum})`);

  return checks;
}

function byteLengthBounds(minimum?: number, maximum?: number) {
  const checks: Array<string> = [];

  if (minimum !== undefined)
    checks.push(
      `Schema.makeFilter((value) => utf8.encode(value).byteLength >= ${minimum}, { description: "at least ${minimum} UTF-8 bytes" })`,
    );

  if (maximum !== undefined)
    checks.push(
      `Schema.makeFilter((value) => utf8.encode(value).byteLength <= ${maximum}, { description: "at most ${maximum} UTF-8 bytes" })`,
    );

  return checks;
}

function stringSchema(
  ctx: Context,
  node: Extract<Node, { readonly type: "string" }>,
) {
  const schema =
    node.format === undefined ? "Schema.String" : formats[node.format][0];

  if (Text.startsWith(schema, "Syntax.")) ctx.imports.add("Syntax");

  const checks = byteLengthBounds(node.minLength, node.maxLength);

  if (ctx.target === "package") {
    ctx.imports.add("wellFormed");
    checks.push("wellFormed");
  }

  const { minGraphemes: min, maxGraphemes: max } = node;

  if (node.minLength !== undefined || node.maxLength !== undefined)
    ctx.imports.add("utf8");

  if (min !== undefined || max !== undefined) {
    ctx.imports.add("Iterable");
    ctx.imports.add("Number as Num");
    const range = min === max ? min : `${min ?? 0}–${max ?? "∞"}`;

    checks.push(`Schema.makeFilter((value) =>
      Num.between(Iterable.size(graphemes.segment(value)), {
        minimum: ${min ?? 0}, maximum: ${max ?? Infinity}
      }), { description: "${range} grapheme${range === 1 ? "" : "s"}" })`);
  }

  if (node.format === undefined || checks.length > 0) ctx.imports.add("Schema");

  return checked(schema, checks);
}

type ObjectMode = "json" | "cbor";

type Mode = CheckSite["mode"];

const isJsonArray = (value: Schema.Json): value is Schema.JsonArray =>
  Arr.isArray(value);

// Computed keys keep "__proto__" a data property in emitted object literals.
function argumentLiteral(value: Schema.Json): string {
  if (!Predicate.isObjectKeyword(value)) return Formatter.formatJson(value);

  if (isJsonArray(value))
    return `[${Arr.join(Arr.map(value, argumentLiteral), ", ")}]`;

  return fieldMap(
    Arr.map(
      Rec.toEntries(value),
      ([name, item]) => `${key(name)}: ${argumentLiteral(item)}`,
    ),
  );
}

type CheckNode = Extract<Node, { readonly type: CheckSite["kind"] }>;

const extensionChecks = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  node: CheckNode,
  { mode, tagged = false }: { mode: Mode; tagged?: boolean },
) {
  const data: Readonly<Record<string, Schema.Json>> = node;

  const entries = Arr.filter(Rec.toEntries(data), ([name]) =>
    Text.startsWith(name, "x-"),
  );

  if (entries.length === 0) return [];

  const declaredKeys = node.type === "object" ? Rec.keys(node.properties) : [];

  if (tagged) declaredKeys.push("$type");

  const site: CheckSite = {
    id: at.document.id,
    path: at.path,
    kind: node.type,
    mode,
    tagged,
    declaredKeys,
  };

  return yield* Effect.forEach(entries, ([name, value]) =>
    Effect.gen(function* () {
      const position = child(at, name);
      const binding = ctx.extensions.get(name);

      if (binding === undefined)
        return yield* failure(position, "Unregistered Lexicon extension.");

      if (binding.on !== node.type)
        return yield* failure(position, `Expected a ${binding.on} definition.`);

      if ("default" in node)
        return yield* failure(
          position,
          "Cannot verify a default with an application check.",
        );

      if (mode === "cbor" && node.type === "object" && !tagged)
        return yield* failure(
          position,
          "Untagged CBOR objects discard extra fields before checks run.",
        );

      const args = yield* binding.resolve(value, site).pipe(
        Effect.flatMap(parseArguments),
        Effect.catch((cause) =>
          failure(
            position,
            Predicate.isString(cause) ? cause : "Invalid extension arguments.",
            Schema.isSchemaError(cause) ? cause : undefined,
          ),
        ),
      );

      const alias =
        ctx.factories.get(binding.from) ?? `Checks${ctx.factories.size}`;

      ctx.factories.set(binding.from, alias);

      return `${alias}.${binding.name}(${Arr.join(Arr.map(args, argumentLiteral), ", ")})`;
    }),
  );
});

const readRecord = Effect.fnUntraced(function* (at: Position) {
  const node = yield* Schema.decodeUnknownEffect(RecordNode)(
    at.document.defs["main"],
    strict,
  ).pipe(
    Effect.catch((cause) => failure(at, "Invalid record definition.", cause)),
  );

  if (Rec.has(node.record.properties, "$type"))
    return yield* failure(at, "Record fields cannot redeclare $type.");

  return node;
});

const reference = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  ref: string,
  kind: "field" | "object" | "union",
) {
  const [namespace, name = "main", extra] = Text.split(ref, "#");
  const id = namespace === "" ? at.document.id : namespace;
  const document = ctx.documents.get(id);
  const canonical = `${id}#${name}`;

  if (
    ref === "" ||
    extra !== undefined ||
    !isNsid(id) ||
    document === undefined ||
    !Rec.has(document.defs, name)
  )
    return yield* Effect.fail({
      location: location(at),
      reason: reasons.UnresolvedReference({ ref }),
    });

  const definition = document.defs[name];

  const position = {
    document,
    path: [name],
  };

  if (name === "main" && definition?.["type"] === "record") {
    const node = yield* readRecord(position);

    return {
      position: child(position, "record"),
      tag: id,
      tagged: true,
      definition: node.record,
    };
  }

  if (
    definition?.["type"] !== "object" &&
    !(kind === "field" && definition?.["type"] === "string")
  )
    return yield* failure(
      at,
      `Reference ${literal(ref)} must target an object${kind === "field" ? ", record or string" : " or record"} definition.`,
    );

  return {
    position,
    tag: name === "main" ? id : canonical,
    tagged: kind === "union",
    definition,
  };
});

// A back edge defers the entire union. openUnion reads its members' tags
// immediately, so suspending just the recursive member would lose its tag.
function suspend(
  ctx: Context,
  expression: string,
  members: ReadonlyArray<ReferenceEntry>,
  future?: string,
) {
  ctx.imports.add("Schema");

  for (const member of members) {
    if (member.suspended) continue;

    member.suspended = true;
    const { name } = member;

    ctx.declarations.push(
      `export interface Type_${name} extends Schema.Schema.Type<typeof ${name}> {}`,
      `export interface Encoded_${name} extends Schema.Codec.Encoded<typeof ${name}> {}`,
    );
  }

  const types = (side: "Type" | "Encoded") => {
    const alternatives = Arr.map(members, ({ name }) => `${side}_${name}`);

    if (future) alternatives.push(`ReturnType<typeof ${future}>["${side}"]`);

    return Arr.join(alternatives, " | ");
  };

  return `Schema.suspend((): Schema.Codec<${types("Type")}, ${types("Encoded")}> => ${expression})`;
}

const restSchema = (ctx: Context) =>
  ctx.native ? "Lexicon.NativeValue" : "Lexicon.JsonValue";

function referenceSchemaType(
  ctx: Context,
  name: string,
  mode: ObjectMode,
  tag?: string,
) {
  const fields = `typeof fields_${name}`;

  if (mode === "json")
    return `Lexicon.ObjectCodec<${fields}, typeof ${restSchema(ctx)}>`;

  return tag === undefined
    ? `Schema.Struct<${fields}>`
    : `Lexicon.TypedObject<${literal(tag)}, ${fields}>`;
}

function referenceName(prefix: string, position: Position) {
  const nsid = Text.replace(
    Text.replace(position.document.id, /\./g, "_"),
    /-/g,
    "$",
  );

  const fragment = Text.replace(position.path[0] ?? "main", /-/g, "$");

  return `${prefix}_${nsid}__${fragment}`;
}

const emitReference = Effect.fnUntraced(function* (
  ctx: Context,
  {
    position,
    tag,
    definition,
    tagged,
  }: Effect.Success<ReturnType<typeof reference>>,
  mode: ObjectMode,
) {
  const prefix = tagged ? `tag_${mode}` : mode;
  const cacheKey = `${prefix}:${tag}`;
  const existing = ctx.references.get(cacheKey);

  if (existing !== undefined) return existing;

  const node = yield* readNode(position, definition);
  const name = referenceName(prefix, position);
  const entry = { name, pending: node.type === "object", suspended: false };

  ctx.references.set(cacheKey, entry);

  if (node.type !== "object") {
    ctx.declarations.push(
      `const ${name} = ${yield* emit(ctx, position, node, mode)};`,
    );

    return entry;
  }

  const json = mode === "json" && ctx.target === "package";

  if ((tagged || json) && Rec.has(node.properties, "$type"))
    return yield* failure(
      position,
      "Expected an object without an explicit $type.",
    );

  if (json || !tagged) ctx.imports.add("Schema");

  const properties = yield* emitFields(ctx, position, node, mode);
  entry.pending = false;

  if (json) {
    const tagSchema = `Schema.Literal(${literal(tag)})`;
    properties.push(
      `$type: ${tagged ? tagSchema : `Schema.optionalKey(${tagSchema})`}`,
    );
  }

  const fields = fieldMap(properties);

  const build = (value: string) =>
    tagged && !json
      ? `Lexicon.typedObject(${literal(tag)}, ${value})`
      : struct(ctx, value, mode);

  const checks = yield* extensionChecks(ctx, position, node, { mode, tagged });

  // Export the schema type so downstream declarations can name it instead of expanding every reference.
  if (ctx.target === "package") {
    const schema = referenceSchemaType(
      ctx,
      name,
      mode,
      tagged ? tag : undefined,
    );

    ctx.declarations.push(
      `const fields_${name} = ${fields} as const;`,
      `export type ${name} = ${schema};`,
      `const ${name}: ${name} = ${checked(build("fields_" + name), checks)};`,
    );
  } else
    ctx.declarations.push(`const ${name} = ${checked(build(fields), checks)};`);

  return entry;
});

const resolveReference = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  { ref, kind }: { ref: string; kind: "field" | "object" },
  mode: ObjectMode,
): Effect.fn.Return<string, Diagnostic> {
  const target = yield* reference(ctx, at, ref, kind);
  const entry = yield* emitReference(ctx, target, mode);
  const schema = entry.pending ? suspend(ctx, entry.name, [entry]) : entry.name;

  return target.tagged ? taggedSchema(ctx, schema, mode) : schema;
});

const emitUnion = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  node: Extract<Node, { readonly type: "union" }>,
  mode: ObjectMode,
): Effect.fn.Return<string, Diagnostic> {
  if (node.closed && node.refs.length === 0)
    return yield* failure(at, "A closed union must have a reference.");

  const tags = new Set<string>();

  if (node.closed) ctx.imports.add("Schema");

  ctx.imports.add("Lexicon");

  const members = yield* Effect.forEach(node.refs, (ref) =>
    Effect.gen(function* () {
      const target = yield* reference(ctx, at, ref, "union");

      if (tags.has(target.tag))
        return yield* failure(
          at,
          `Duplicate union tag ${literal(target.tag)}.`,
        );

      tags.add(target.tag);

      return yield* emitReference(ctx, target, mode);
    }),
  );

  const names = Arr.map(members, (entry) => entry.name);

  const fallback =
    !node.closed && mode === "json" && ctx.target === "package"
      ? restSchema(ctx)
      : undefined;

  const options = fallback ? `, { fallback: ${fallback} }` : "";
  const expression = `${node.closed ? "Schema.Union" : "Lexicon.openUnion"}([${Arr.join(names, ", ")}]${options})`;

  if (!Arr.some(members, (entry) => entry.pending))
    return taggedSchema(ctx, expression, mode);

  const future = fallback
    ? `Lexicon.openUnion<[], typeof ${fallback}>`
    : "Lexicon.openUnion<[]>";

  const union = suspend(
    ctx,
    expression,
    members,
    node.closed ? undefined : future,
  );

  return taggedSchema(ctx, union, mode);
});

function taggedSchema(ctx: Context, schema: string, mode: ObjectMode) {
  if (mode === "cbor" || ctx.target === "package") return schema;
  ctx.imports.add("Schema");

  return `Lexicon.JsonObject.pipe(Schema.decodeTo(${schema}))`;
}

const emitArray = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  node: Extract<Node, { readonly type: "array" }>,
  mode: ObjectMode | "params",
): Effect.fn.Return<string, Diagnostic> {
  ctx.imports.add("Schema");

  const item = yield* emitNode(
    ctx,
    child(at, "items"),
    node.items,
    mode === "params" ? "param-item" : mode,
  );

  return checked(
    `Schema.Array(${item})`,
    lengthBounds(node.minLength, node.maxLength),
  );
});

function bytesSchema(
  ctx: Context,
  node: Extract<Node, { readonly type: "bytes" }>,
  mode: ObjectMode,
) {
  if (
    mode === "cbor" ||
    !ctx.native ||
    node.minLength !== undefined ||
    node.maxLength !== undefined
  )
    ctx.imports.add("Schema");

  if (mode === "cbor")
    return checked(
      "Schema.Uint8Array",
      lengthBounds(node.minLength, node.maxLength),
    );

  ctx.imports.add("Lexicon");

  if (ctx.native)
    return checked(
      "Lexicon.NativeBytes",
      lengthBounds(node.minLength, node.maxLength),
    );

  ctx.imports.add("jsonBytes");

  if (node.minLength === undefined && node.maxLength === undefined)
    return "jsonBytes";

  ctx.imports.add("Number as Num");
  ctx.imports.add("String as Text");

  return `jsonBytes.check(Schema.makeFilter(({ $bytes }) =>
    Num.between(Math.floor(Text.replace($bytes, /={1,2}$/, "").length * 3 / 4), {
      minimum: ${node.minLength ?? 0}, maximum: ${node.maxLength ?? Infinity}
    }), { expected: "a byte string of length ${node.minLength ?? 0}–${node.maxLength ?? "∞"}" }))`;
}

function linkSchema(ctx: Context, mode: ObjectMode) {
  if (mode === "cbor") {
    ctx.imports.add("LexCbor");

    return "LexCbor.CidLink";
  }

  ctx.imports.add("Lexicon");

  return ctx.native ? "Lexicon.NativeLink" : "Lexicon.JsonLink";
}

function jsonField(
  ctx: Context,
  node: Extract<Node, { readonly type: "blob" | "unknown" }>,
) {
  ctx.imports.add("Lexicon");

  if (node.type === "unknown")
    return ctx.native ? "Lexicon.NativeObject" : "Lexicon.JsonObject";

  const { accept, maxSize } = node;

  return `Lexicon.${ctx.native ? "nativeBlob" : "blob"}(${Formatter.formatJson({ accept, maxSize })})`;
}

function emitObject(
  ctx: Context,
  at: Position,
  node: Extract<Node, { readonly type: "union" | "object" | "ref" }>,
  { mode, kind }: { mode: ObjectMode; kind: "field" | "object" },
) {
  if (node.type === "ref")
    return resolveReference(ctx, at, { ref: node.ref, kind }, mode);

  return node.type === "union"
    ? emitUnion(ctx, at, node, mode)
    : emitStruct(ctx, at, node, mode);
}

const emitBase = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  node: Node,
  mode: Mode,
): Effect.fn.Return<string, Diagnostic> {
  if (mode !== "params" && "default" in node)
    return yield* failure(
      at,
      "Defaults are supported only on optional query parameters.",
    );

  switch (node.type) {
    case "boolean":
      ctx.imports.add("Schema");

      return yield* emitScalar(
        at,
        node,
        () => true,
        () => "Schema.Boolean",
      );
    case "integer":
      ctx.imports.add("Schema");

      return yield* emitScalar(
        at,
        node,
        (value) => within(value, node.minimum, node.maximum),
        () => checked("Schema.Int", numericBounds(node.minimum, node.maximum)),
      );
    case "string":
      if (node.const !== undefined || node.enum !== undefined)
        ctx.imports.add("Schema");

      return yield* emitScalar(
        at,
        node,
        (value) => validString(node, value),
        () => stringSchema(ctx, node),
      );
    case "array":
      if (mode !== "param-item") return yield* emitArray(ctx, at, node, mode);
      break;
    case "ref":
    case "union":
    case "object":
      if (mode === "json" || mode === "cbor")
        return yield* emitObject(ctx, at, node, { mode, kind: "field" });
      break;
    case "bytes":
      if (mode === "json" || mode === "cbor")
        return bytesSchema(ctx, node, mode);
      break;
    case "cid-link":
      if (mode === "json" || mode === "cbor") return linkSchema(ctx, mode);
      break;
    case "blob":
    case "unknown":
      if (mode === "json") return jsonField(ctx, node);
      break;
  }

  const context = mode === "cbor" ? `${mode} payloads` : "query parameters";

  return yield* failure(at, `Unsupported ${node.type} in ${context}.`);
});

const emit = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  node: Node,
  mode: Mode,
): Effect.fn.Return<string, Diagnostic> {
  const base = yield* emitBase(ctx, at, node, mode);

  if (
    node.type === "boolean" ||
    node.type === "integer" ||
    node.type === "string"
  )
    return checked(base, yield* extensionChecks(ctx, at, node, { mode }));

  return base;
});

const readNode = (at: Position, source: Schema.JsonObject) =>
  parseNode(source, strict).pipe(
    Effect.catch((cause) =>
      failure(at, "Invalid or unsupported Lexicon field.", cause),
    ),
  );

const emitNode = (
  ctx: Context,
  at: Position,
  source: Schema.JsonObject,
  mode: Mode,
) =>
  readNode(at, source).pipe(
    Effect.flatMap((node) => emit(ctx, at, node, mode)),
  );

interface ObjectFields {
  readonly properties: Readonly<Record<string, Schema.JsonObject>>;
  readonly required?: ReadonlyArray<string>;
  readonly nullable?: ReadonlyArray<string>;
}

const within = (value: number, minimum?: number, maximum?: number) =>
  (minimum === undefined || value >= minimum) &&
  (maximum === undefined || value <= maximum);

const utf8 = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function validString(
  node: Extract<Node, { readonly type: "string" }>,
  value: string,
) {
  return (
    Text.isWellFormed(value) &&
    within(utf8.encode(value).byteLength, node.minLength, node.maxLength) &&
    within(
      Iterable.size(graphemes.segment(value)),
      node.minGraphemes,
      node.maxGraphemes,
    ) &&
    (node.format === undefined || formats[node.format][1](value))
  );
}

const emitScalar = Effect.fnUntraced(function* <
  A extends string | number | boolean,
>(
  at: Position,
  node: {
    readonly enum?: ReadonlyArray<A>;
    readonly const?: A;
    readonly default?: A;
  },
  valid: (value: A) => boolean,
  base: () => string,
) {
  const values = node.enum;

  // Literal schemas replace the base schema, so check every choice before emitting it.
  if (values !== undefined && Arr.some(values, (value) => !valid(value)))
    return yield* failure(at, "An enum member does not satisfy its schema.");

  const accepts = (value: A) =>
    values === undefined ? valid(value) : Arr.contains(values, value);

  if (node.const !== undefined) {
    if (node.default !== undefined)
      return yield* failure(at, "A field cannot have both const and default.");

    if (!accepts(node.const))
      return yield* failure(at, "The const value does not satisfy its schema.");

    return `Schema.Literal(${literal(node.const)})`;
  }

  if (node.default !== undefined && !accepts(node.default))
    return yield* failure(
      at,
      "Query parameter default does not satisfy its schema.",
    );

  return values === undefined
    ? base()
    : `Schema.Literals(${Formatter.formatJson(values)})`;
});

function withPresence(
  node: Node,
  expression: string,
  {
    required,
    mode,
    ctx,
  }: { readonly required: boolean; readonly mode: Mode; readonly ctx: Context },
) {
  if (required) return expression;

  const defaultValue = "default" in node ? node.default : undefined;

  if (mode === "params" && defaultValue !== undefined) {
    ctx.imports.add("Effect");

    const value =
      literal(defaultValue) +
      (node.type === "string" || "enum" in node ? " as const" : "");

    return `${expression}.pipe(Schema.withDecodingDefaultKey(Effect.succeed(${value})), Schema.withConstructorDefault(Effect.succeed(${value})))`;
  }

  return `Schema.optionalKey(${expression})`;
}

const emitFields = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  object: ObjectFields,
  mode: ObjectMode | "params",
): Effect.fn.Return<Array<string>, Diagnostic> {
  const required = new Set(object.required);
  const nullable = new Set(object.nullable);

  const undeclared = Arr.findFirst(
    [...required, ...nullable],
    (name) => !Rec.has(object.properties, name),
  );

  if (Option.isSome(undeclared))
    return yield* failure(
      at,
      `Presence rule names undeclared field ${literal(undeclared.value)}.`,
    );

  return yield* Effect.forEach(
    Rec.toEntries(object.properties),
    ([name, source]) =>
      Effect.gen(function* () {
        const position = child(at, name);

        if (name.length === 0 || !Text.isWellFormed(name))
          return yield* failure(
            position,
            "Expected a nonempty Unicode property name.",
          );

        const node = yield* readNode(position, source);

        if (mode === "params" && "default" in node && required.has(name))
          return yield* failure(
            position,
            "Defaults are supported only on optional query parameters.",
          );

        const expression = yield* emit(ctx, position, node, mode);

        if (nullable.has(name) || !required.has(name))
          ctx.imports.add("Schema");

        const schema = nullable.has(name)
          ? `Schema.NullOr(${expression})`
          : expression;

        const field = withPresence(node, schema, {
          required: required.has(name),
          mode,
          ctx,
        });

        return `${key(name)}: ${field}`;
      }),
  );
});

const fieldMap = (fields: ReadonlyArray<string>) =>
  `{${Arr.join(fields, ", ")}}`;

// Public JSON schemas keep extension fields. The SDK's internal descriptors
// need plain structs for Repo's field mapping, as do URL parameter schemas.
function struct(ctx: Context, fields: string, mode: Mode) {
  const schema = `Schema.Struct(${fields})`;

  if (ctx.target !== "package" || mode !== "json") return schema;

  ctx.imports.add("Lexicon");

  return `Lexicon.object(${fields}, ${restSchema(ctx)})`;
}

const emitStruct = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  object:
    | Extract<Node, { readonly type: "object" }>
    | (ObjectFields & { readonly type: "params" }),
  mode: ObjectMode | "params",
): Effect.fn.Return<string, Diagnostic> {
  if (mode !== "json" || ctx.target === "internal") ctx.imports.add("Schema");

  const fields = yield* emitFields(ctx, at, object, mode);

  const base = struct(ctx, fieldMap(fields), mode);

  return object.type === "params"
    ? base
    : checked(base, yield* extensionChecks(ctx, at, object, { mode }));
});

const emitRecord = Effect.fnUntraced(function* (
  ctx: Context,
  document: Document,
) {
  const at = { document, path: ["main"] };

  const node = yield* readRecord(at);
  let rule: string;

  switch (node.key) {
    case "tid":
    case "any":
      rule = literal(node.key);
      break;
    case "nsid":
      ctx.imports.add("Syntax");
      rule = "Syntax.Nsid";
      break;
    default: {
      const fixed = Text.slice(node.key, "literal:".length);

      if (
        !Text.startsWith(node.key, "literal:") ||
        !Schema.is(Syntax.RecordKey)(fixed)
      )
        return yield* failure(child(at, "key"), "Invalid record key rule.");
      ctx.imports.add("Schema");
      rule = `Schema.Literal(${literal(fixed)})`;
    }
  }

  ctx.imports.add("Lexicon");

  const position = child(at, "record");

  const id = literal(document.id);

  if (ctx.target === "package") {
    const record = yield* emitReference(
      ctx,
      { position, definition: node.record, tag: document.id, tagged: true },
      "json",
    );

    return `${key(document.id)}: Lexicon.collection(${id}, {key: ${rule}, tagged: ${record.name}})`;
  }

  const fields = fieldMap(
    yield* emitFields(ctx, position, node.record, "json"),
  );

  return `${key(document.id)}: Lexicon.collection(${id}, {key: ${rule}, fields: ${fields}})`;
});

type SubscriptionUnion = Extract<
  typeof Operation.Type,
  { readonly type: "subscription" }
>["message"]["schema"];

const emitMessages = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  union: SubscriptionUnion,
) {
  if (union.closed && union.refs.length === 0)
    return yield* failure(at, "A closed message union must have a reference.");

  const tags = new Set<string>();

  // The event header only carries a fragment of the subscription's NSID.
  const messages = yield* Effect.forEach(union.refs, (ref) =>
    Effect.gen(function* () {
      const [namespace, name, extra] = Text.split(ref, "#");

      if (
        (namespace !== "" && namespace !== at.document.id) ||
        !name ||
        extra !== undefined
      )
        return yield* failure(
          at,
          `Message reference ${literal(ref)} must name a fragment in this Lexicon.`,
        );

      const tag = `#${name}`;

      if (tags.has(tag))
        return yield* failure(at, `Duplicate message tag ${literal(tag)}.`);

      tags.add(tag);

      const schema = yield* resolveReference(
        ctx,
        at,
        { ref, kind: "object" },
        "cbor",
      );

      return `${key(tag)}: ${schema}`;
    }),
  );

  return `message: {${Arr.join(messages, ", ")}}`;
});

const emitOperation = Effect.fnUntraced(function* (
  ctx: Context,
  document: Document,
) {
  const at = { document, path: ["main"] };

  const operation = yield* parseOperation(document.defs["main"], strict).pipe(
    Effect.catch((cause) =>
      failure(at, "Invalid or unsupported XRPC operation.", cause),
    ),
  );

  const fields: Array<string> = [];

  if (operation.parameters !== undefined) {
    const params = yield* emitStruct(
      ctx,
      child(at, "parameters"),
      operation.parameters,
      "params",
    );

    fields.push(`params: ${params}`);
  }

  if (operation.type === "subscription") {
    fields.push(
      yield* emitMessages(ctx, child(at, "message"), operation.message.schema),
    );
  } else {
    const input = operation.type === "procedure" ? operation.input : undefined;

    yield* Effect.forEach(
      [
        ["input", input],
        ["output", operation.output],
      ] as const,
      ([role, body]) =>
        Effect.gen(function* () {
          if (body === undefined) return undefined;

          if (!("schema" in body)) {
            fields.push(`${role}: Xrpc.bytes(${literal(body.encoding)})`);

            return undefined;
          }

          const position = child(at, role);
          const node = yield* readNode(position, body.schema);

          if (
            node.type !== "object" &&
            node.type !== "ref" &&
            node.type !== "union"
          )
            return yield* failure(
              position,
              "A JSON body must use an object, an object reference or a union in this generator.",
            );

          const schema = yield* emitObject(ctx, position, node, {
            mode: "json",
            kind: "object",
          });

          fields.push(`${role}: Xrpc.json(${schema})`);

          return undefined;
        }),
      { discard: true },
    );
  }

  if (operation.errors !== undefined)
    fields.push(
      `errors: [${Arr.join(
        Arr.map(operation.errors, ({ name }) => literal(name)),
        ", ",
      )}]`,
    );

  return `${key(document.id)}: Xrpc.${operation.type}(${literal(document.id)}, { ${Arr.join(fields, ", ")} })`;
});

type Target = "package" | "internal";

function emitFragments(ctx: Context, document: Document) {
  const names = Arr.filter(Rec.keys(document.defs), (name) => {
    const kind = document.defs[name]?.["type"];

    return kind === "object" || kind === "string";
  });

  return Effect.forEach(Arr.sort(names, Text.Order), (name) =>
    Effect.gen(function* () {
      const at = { document, path: [name] };
      const target = yield* reference(ctx, at, `#${name}`, "field");
      const schema = yield* emitReference(ctx, target, "json");

      return `${key(target.tag)}: ${schema.name}`;
    }),
  );
}

function moduleHeader({ target, imports, factories }: Context) {
  const lines = [
    "// Generated by effect-atproto/lexicon-generator. Edit the source Lexicons instead.",
  ];

  const effect = Arr.filter(
    ["Effect", "Iterable", "Number as Num", "Schema", "String as Text"],
    (name) => imports.has(name),
  );

  if (effect.length > 0)
    lines.push(`import { ${Arr.join(effect, ", ")} } from "effect";`);

  const modules = ["Xrpc", "Lexicon", "LexCbor", "Syntax"];

  lines.push(
    ...Arr.map(
      Arr.filter(modules, (name) => imports.has(name)),
      (name) => {
        const path =
          target === "internal" ? `../${name}.js` : `effect-atproto/${name}`;

        return `import * as ${name} from "${path}";`;
      },
    ),
  );

  lines.push(
    ...Arr.map(
      Arr.fromIterable(factories),
      ([from, alias]) => `import * as ${alias} from ${literal(from)};`,
    ),
  );

  if (imports.has("utf8")) lines.push("", "const utf8 = new TextEncoder();");

  if (imports.has("wellFormed"))
    lines.push(
      "",
      'const wellFormed = Schema.isPattern(/^[^\\uD800-\\uDFFF]*$/u, { description: "well-formed Unicode" });',
    );

  if (imports.has("jsonBytes"))
    lines.push("", "const jsonBytes = Schema.toEncoded(Lexicon.NativeBytes);");

  if (imports.has("Iterable"))
    lines.push(
      "",
      'const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });',
    );

  return lines;
}

function moduleSource(
  ctx: Context,
  operations: ReadonlyArray<string>,
  collections: ReadonlyArray<string>,
  fragments: ReadonlyArray<string>,
) {
  const { target, declarations } = ctx;
  const lines = moduleHeader(ctx);

  if (declarations.length > 0) lines.push("", Arr.join(declarations, "\n\n"));

  if (fragments.length > 0)
    lines.push(
      "",
      "/** Object and string schemas keyed by canonical Lexicon reference. */",
      "export const fragments = {",
      Arr.join(fragments, ",\n"),
      "} as const;",
    );

  if (collections.length > 0)
    lines.push(
      "",
      target === "internal"
        ? "/** @internal */"
        : "/** Record collections generated from the bundled Lexicons. */",
      "export const collections = {",
      Arr.join(collections, ",\n"),
      "};",
    );

  if (operations.length > 0)
    lines.push(
      "",
      target === "internal"
        ? "/** @internal */"
        : "/** XRPC contracts generated from the bundled Lexicons. */",
      "export const endpoints = {",
      Arr.join(operations, ",\n"),
      "};",
    );

  return Arr.join(lines, "\n") + "\n";
}

const parseOptions = Schema.decodeUnknownEffect(
  Schema.Struct({
    fragments: Schema.optionalKey(Schema.Boolean),
    representation: Schema.optionalKey(Schema.Literals(["json", "native"])),
    extensions: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Unknown),
    ),
  }),
);

const validCheck = Schema.is(
  Schema.Struct({
    on: Schema.Literals(["boolean", "string", "integer", "object"]),
    from: Schema.String.check(Schema.isPattern(/\S/)),
    name: Schema.String.check(Schema.isPattern(/^[A-Za-z_$][A-Za-z0-9_$]*$/)),
    resolve: Schema.declare(Predicate.isFunction),
  }),
);

/** @internal */
export const compile = Effect.fnUntraced(function* (
  sources: ReadonlyArray<Source | Document>,
  target: Target,
  options: GenerateOptions = {},
): Effect.fn.Return<string, Diagnostic> {
  yield* parseOptions(options, strict).pipe(
    Effect.mapError((cause) => ({
      location: "options",
      reason: reasons.InvalidDefinition({
        detail: "Invalid generator options.",
        cause,
      }),
    })),
  );

  const extensions = new Map<string, Check>(
    Rec.toEntries(options.extensions ?? {}),
  );

  const invalid = Arr.findFirst(
    extensions,
    ([name, binding]) => !/^x-.+$/.test(name) || !validCheck(binding),
  );

  if (Option.isSome(invalid))
    return yield* Effect.fail({
      location: `extensions.${invalid.value[0]}`,
      reason: reasons.UnsupportedDefinition({
        detail: "Invalid extension binding.",
      }),
    });

  const documents = new Map<string, Document>();

  yield* Effect.forEach(
    sources,
    (source) =>
      Effect.gen(function* () {
        const name = "contents" in source ? source.name : source.id;

        const document = yield* (
          "contents" in source
            ? parseText(source.contents, strict)
            : parseDocument(source, strict)
        ).pipe(
          Effect.mapError((cause) => ({
            location: name,
            reason: reasons.InvalidDocument({ cause }),
          })),
        );

        if (documents.has(document.id))
          return yield* Effect.fail({
            location: name,
            reason: reasons.DuplicateDocument({ id: document.id }),
          });

        documents.set(document.id, document);

        return undefined;
      }),
    { discard: true },
  );

  const sorted = Arr.sort(Arr.fromIterable(documents.keys()), Text.Order);
  const imports = new Set<string>();

  const ctx: Context = {
    target,
    native: options.representation === "native",
    extensions,
    factories: new Map(),
    documents,
    imports,
    references: new Map(),
    declarations: [],
  };

  const operations: Array<string> = [];
  const collections: Array<string> = [];
  const fragments: Array<string> = [];

  yield* Effect.forEach(
    sorted,
    (id) =>
      Effect.gen(function* () {
        const document = documents.get(id);

        if (document === undefined) return;

        if (target === "package" && options.fragments)
          fragments.push(...(yield* emitFragments(ctx, document)));

        const main = document.defs["main"];

        if (
          main === undefined ||
          main["type"] === "object" ||
          main["type"] === "string"
        )
          return;

        if (main["type"] === "record")
          collections.push(yield* emitRecord(ctx, document));
        else operations.push(yield* emitOperation(ctx, document));
      }),
    { discard: true },
  );

  if (
    operations.length === 0 &&
    collections.length === 0 &&
    fragments.length === 0
  )
    return yield* Effect.fail({
      location: "lexicons",
      reason: reasons.UnsupportedDefinition({
        detail:
          "No XRPC operations, records or selected fragments to generate.",
      }),
    });

  if (operations.length > 0) imports.add("Xrpc");

  return moduleSource(ctx, operations, collections, fragments);
});
