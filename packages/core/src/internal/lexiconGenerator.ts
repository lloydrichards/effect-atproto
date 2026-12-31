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
  Schema,
  String as Text,
} from "effect";
import type {
  Document,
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
  const { minGraphemes: min, maxGraphemes: max } = node;

  if (checks.length > 0) ctx.imports.add("utf8");

  if (min !== undefined || max !== undefined) {
    ctx.imports.add("Iterable");
    ctx.imports.add("Number as Num");
    const range = min === max ? min : `${min ?? 0}–${max ?? "∞"}`;

    checks.push(`Schema.makeFilter((value) => value.isWellFormed() &&
      Num.between(Iterable.size(graphemes.segment(value)), {
        minimum: ${min ?? 0}, maximum: ${max ?? Infinity}
      }), { description: "${range} grapheme${range === 1 ? "" : "s"}" })`);
  }

  if (node.format === undefined || checks.length > 0) ctx.imports.add("Schema");

  return checked(schema, checks);
}

type ObjectMode = "json" | "cbor";

type Mode = ObjectMode | "params" | "param-item";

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

  if (
    kind === "union" &&
    name === "main" &&
    definition?.["type"] === "record"
  ) {
    const node = yield* readRecord(position);

    return {
      position: child(position, "record"),
      tag: id,
      definition: node.record,
    };
  }

  if (
    definition?.["type"] !== "object" &&
    !(kind === "field" && definition?.["type"] === "string")
  )
    return yield* failure(
      at,
      `Reference ${literal(ref)} must target an object${kind === "field" ? " or string" : ""} definition.`,
    );

  return {
    position,
    tag: name === "main" ? id : canonical,
    definition,
  };
});

// A back edge defers the entire union. openUnion reads its members' tags
// immediately, so suspending just the recursive member would lose its tag.
function suspend(
  ctx: Context,
  expression: string,
  members: ReadonlyArray<ReferenceEntry>,
  open = false,
) {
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

    if (open)
      alternatives.push(`ReturnType<typeof Lexicon.openUnion<[]>>["${side}"]`);

    return Arr.join(alternatives, " | ");
  };

  return `Schema.suspend((): Schema.Codec<${types("Type")}, ${types("Encoded")}> => ${expression})`;
}

function referenceSchemaType(name: string, mode: ObjectMode, tag?: string) {
  const fields = `typeof fields_${name}`;

  if (tag !== undefined)
    return `Lexicon.TypedObject<${literal(tag)}, ${fields}>`;

  const schema = `Schema.Struct<${fields}>`;

  return mode === "json"
    ? `Schema.StructWithRest<${schema}, readonly [typeof extensions]>`
    : schema;
}

const emitReference = Effect.fnUntraced(function* (
  ctx: Context,
  { position, tag, definition }: Effect.Success<ReturnType<typeof reference>>,
  mode: ObjectMode,
  tagged: boolean,
) {
  const prefix = tagged ? `tag_${mode}` : mode;
  const cacheKey = `${prefix}:${tag}`;
  const existing = ctx.references.get(cacheKey);

  if (existing !== undefined) return existing;

  const node = yield* readNode(position, definition);

  if (node.type !== "object")
    return {
      name: yield* emit(ctx, position, node, mode),
      pending: false,
      suspended: false,
    };

  const open = mode === "json" && ctx.target === "package" && !tagged;

  if ((tagged || open) && Rec.has(node.properties, "$type"))
    return yield* failure(
      position,
      "Expected an object without an explicit $type.",
    );

  const nsid = Text.replace(
    Text.replace(position.document.id, /\./g, "_"),
    /-/g,
    "$",
  );

  const name = `${prefix}_${nsid}__${position.path[0]}`;
  const entry = { name, pending: true, suspended: false };

  ctx.references.set(cacheKey, entry);
  ctx.imports.add("Schema");

  const properties = yield* emitFields(ctx, position, node, mode);
  entry.pending = false;

  if (open)
    properties.push(
      `$type: Schema.optionalKey(Schema.Literal(${literal(tag)}))`,
    );

  const fields = fieldMap(properties);

  const build = (value: string) =>
    tagged
      ? `Lexicon.typedObject(${literal(tag)}, ${value})`
      : struct(ctx, value, mode);

  // Export the schema type so downstream declarations can name it instead of expanding every reference.
  if (ctx.target === "package") {
    const schema = referenceSchemaType(name, mode, tagged ? tag : undefined);

    ctx.declarations.push(
      `const fields_${name} = ${fields} as const;`,
      `export type ${name} = ${schema};`,
      `const ${name}: ${name} = ${build("fields_" + name)};`,
    );
  } else ctx.declarations.push(`const ${name} = ${build(fields)};`);

  return entry;
});

const resolveReference = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  { ref, kind }: { ref: string; kind: "field" | "object" },
  mode: ObjectMode,
): Effect.fn.Return<string, Diagnostic> {
  const target = yield* reference(ctx, at, ref, kind);
  const entry = yield* emitReference(ctx, target, mode, false);

  return entry.pending ? suspend(ctx, entry.name, [entry]) : entry.name;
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

      return yield* emitReference(ctx, target, mode, true);
    }),
  );

  const names = Arr.map(members, (entry) => entry.name);
  const expression = `${node.closed ? "Schema.Union" : "Lexicon.openUnion"}([${Arr.join(names, ", ")}])`;

  const union = Arr.some(members, (entry) => entry.pending)
    ? suspend(ctx, expression, members, !node.closed)
    : expression;

  if (mode === "cbor") return union;
  ctx.imports.add("Schema");

  if (ctx.target === "internal")
    return `Lexicon.JsonObject.pipe(Schema.decodeTo(${union}))`;

  // Tagged variants also serve CBOR and therefore allow unknown extensions.
  // In a JSON object every field, including a union, must satisfy its JSON index.
  ctx.imports.add("jsonVariant");

  return `jsonVariant(${union})`;
});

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
  ctx.imports.add("Schema");

  if (mode === "cbor")
    return checked(
      "Schema.Uint8Array",
      lengthBounds(node.minLength, node.maxLength),
    );

  ctx.imports.add("Lexicon");
  ctx.imports.add("jsonBytes");

  if (node.minLength === undefined && node.maxLength === undefined)
    return "jsonBytes";

  ctx.imports.add("Number as Num");
  ctx.imports.add("String as Text");

  return `jsonBytes.check(Schema.makeFilter(({ $bytes }) =>
    Num.between(Math.floor(Text.replace($bytes, /={1,2}$/, "").length * 3 / 4), {
      minimum: ${node.minLength ?? 0}, maximum: ${node.maxLength ?? Infinity}
    }), { description: "byte length within Lexicon bounds" }))`;
}

function jsonField(
  ctx: Context,
  node: Extract<Node, { readonly type: "blob" | "unknown" }>,
) {
  ctx.imports.add("Lexicon");

  if (node.type === "unknown") return "Lexicon.JsonObject";

  const { accept, maxSize } = node;

  return `Lexicon.blob(${Formatter.formatJson({ accept, maxSize })})`;
}

function emitObject(
  ctx: Context,
  at: Position,
  node: Extract<Node, { readonly type: "union" | "object" | "ref" }>,
  mode: ObjectMode,
) {
  if (node.type === "ref")
    return resolveReference(ctx, at, { ref: node.ref, kind: "object" }, mode);

  return node.type === "union"
    ? emitUnion(ctx, at, node, mode)
    : emitStruct(ctx, at, node, mode);
}

const emit = Effect.fnUntraced(function* (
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

      return "Schema.Boolean";
    case "integer":
      ctx.imports.add("Schema");

      return checked("Schema.Int", numericBounds(node.minimum, node.maximum));
    case "string":
      return stringSchema(ctx, node);
    case "array":
      if (mode !== "param-item") return yield* emitArray(ctx, at, node, mode);
      break;
    case "ref":
      if (mode === "json" || mode === "cbor")
        return yield* resolveReference(
          ctx,
          at,
          { ref: node.ref, kind: "field" },
          mode,
        );
      break;
    case "union":
    case "object":
      if (mode === "json" || mode === "cbor")
        return yield* emitObject(ctx, at, node, mode);
      break;
    case "bytes":
      if (mode === "json" || mode === "cbor")
        return bytesSchema(ctx, node, mode);
      break;
    case "cid-link":
      if (mode === "cbor") {
        ctx.imports.add("LexCbor");

        return "LexCbor.CidLink";
      }

      break;
    case "blob":
    case "unknown":
      if (mode === "json") return jsonField(ctx, node);
      break;
  }

  const context =
    mode === "json" || mode === "cbor"
      ? `${mode} payloads`
      : "query parameters";

  return yield* failure(at, `Unsupported ${node.type} in ${context}.`);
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

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function validDefault(
  node: Extract<Node, { readonly default?: string | number | boolean }>,
) {
  if (node.type === "boolean") return true;

  if (node.default === undefined) return false;

  if (node.type === "integer")
    return within(node.default, node.minimum, node.maximum);

  return (
    Text.isWellFormed(node.default) &&
    within(
      new TextEncoder().encode(node.default).byteLength,
      node.minLength,
      node.maxLength,
    ) &&
    within(
      Iterable.size(graphemes.segment(node.default)),
      node.minGraphemes,
      node.maxGraphemes,
    ) &&
    (node.format === undefined || formats[node.format][1](node.default))
  );
}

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
      literal(defaultValue) + (node.type === "string" ? " as const" : "");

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
        const node = yield* readNode(position, source);

        if (mode === "params" && "default" in node) {
          if (required.has(name))
            return yield* failure(
              position,
              "Defaults are supported only on optional query parameters.",
            );

          if (!validDefault(node))
            return yield* failure(
              position,
              "Query parameter default does not satisfy its schema.",
            );
        }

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
  ctx.imports.add("extensions");

  return `Schema.StructWithRest(${schema}, [extensions]).check(jsonObject)`;
}

const emitStruct = Effect.fnUntraced(function* (
  ctx: Context,
  at: Position,
  object: ObjectFields,
  mode: ObjectMode | "params",
): Effect.fn.Return<string, Diagnostic> {
  ctx.imports.add("Schema");

  const fields = yield* emitFields(ctx, at, object, mode);

  return struct(ctx, fieldMap(fields), mode);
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

  const fields = yield* emitFields(
    ctx,
    child(at, "record"),
    node.record,
    "json",
  );

  return `${key(document.id)}: Lexicon.collection(${literal(document.id)}, {key: ${rule}, fields: ${fieldMap(fields)}})`;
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

          const schema = yield* emitObject(ctx, position, node, "json");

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

function jsonSchemas(imports: ReadonlySet<string>) {
  const lines: Array<string> = [];

  if (imports.has("extensions"))
    lines.push(
      "",
      "const extensions = Schema.Record(Schema.String, Lexicon.JsonValue);",
      "const jsonObject = Schema.makeFilter(Schema.is(Lexicon.JsonObject));",
    );

  if (imports.has("jsonVariant"))
    lines.push(
      "",
      "const jsonVariant = <S extends Schema.Constraint>(schema: S) => {",
      "  const accepts = Schema.is(schema);",
      "  return Lexicon.JsonObject.pipe(",
      '    Schema.refine((value): value is S["Type"] & Lexicon.JsonObject => accepts(value)),',
      "  );",
      "};",
    );

  if (imports.has("jsonBytes"))
    lines.push(
      "",
      "const jsonBytes = Lexicon.JsonValue.pipe(Schema.refine(Schema.is(Schema.Struct({ $bytes: Schema.String }))));",
    );

  return lines;
}

function moduleSource(
  { target, imports, declarations }: Context,
  operations: ReadonlyArray<string>,
  collections: ReadonlyArray<string>,
) {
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

  if (imports.has("utf8")) lines.push("", "const utf8 = new TextEncoder();");

  lines.push(...jsonSchemas(imports));

  if (imports.has("Iterable"))
    lines.push(
      'const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });',
    );

  if (declarations.length > 0) lines.push("", Arr.join(declarations, "\n\n"));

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

/** @internal */
export const compile = Effect.fnUntraced(function* (
  sources: ReadonlyArray<Source | Document>,
  target: Target,
): Effect.fn.Return<string, Diagnostic> {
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
    documents,
    imports,
    references: new Map(),
    declarations: [],
  };

  const operations: Array<string> = [];
  const collections: Array<string> = [];

  yield* Effect.forEach(
    sorted,
    (id) =>
      Effect.gen(function* () {
        const document = documents.get(id);
        const main = document?.defs["main"];

        if (
          document === undefined ||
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

  if (operations.length === 0 && collections.length === 0)
    return yield* Effect.fail({
      location: "lexicons",
      reason: reasons.UnsupportedDefinition({
        detail: "No XRPC operations or records to generate.",
      }),
    });

  if (operations.length > 0) imports.add("Xrpc");

  return moduleSource(ctx, operations, collections);
});
