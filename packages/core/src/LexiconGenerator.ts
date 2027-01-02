/**
 * Generate TypeScript collections and XRPC descriptors from local Lexicon
 * documents with {@link generate}. Register application validation with {@link check}.
 *
 * ## Quickstart
 *
 * **Example** (Compile a directory with your platform's FileSystem and Path)
 *
 * ```ts
 * import { Effect } from "effect";
 * import * as LexiconGenerator from "effect-atproto/lexicon-generator";
 *
 * const build = LexiconGenerator.readDirectory("lexicons").pipe(
 *   Effect.flatMap(LexiconGenerator.generate),
 * );
 * ```
 */

import {
  Array as Arr,
  Cause,
  Data,
  Effect,
  FileSystem,
  Formatter,
  Path,
  type PlatformError,
  Result,
  Schema,
  String as Text,
} from "effect";
import { DocumentFields } from "./internal/lexiconDocument.js";
import { compile } from "./internal/lexiconGenerator.js";

/**
 * Decode an imported Lexicon v1 object. Checks the version, NSID and
 * definition map. {@link generate} checks reachable definitions and
 * resolves references across documents.
 */
export const Document = Schema.Struct(DocumentFields);

/**
 * A decoded Lexicon v1 document, identified by its NSID.
 */
export type Document = typeof Document.Type;

/**
 * Decode JSON text to a {@link Document} or encode a document as JSON text.
 */
export const DocumentFromJsonString = Schema.fromJsonString(Document);

/**
 * JSON text with a file name or other label for diagnostics.
 */
export interface Source {
  readonly name: string;
  readonly contents: string;
}

/**
 * Read a single file as UTF-8. The supplied path becomes the source name.
 * File system failures pass through as platform errors.
 */
export const readSource = Effect.fn("LexiconGenerator.readSource")(function* (
  name: string,
): Effect.fn.Return<
  Source,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const contents = yield* fs.readFileString(name);

  return { name, contents };
});

/**
 * Read JSON files recursively in path order using the caller's FileSystem
 * and Path services. Pass the result to {@link generate} with `Effect.flatMap`.
 */
export const readDirectory = Effect.fn("LexiconGenerator.readDirectory")(
  function* (
    root: string,
  ): Effect.fn.Return<
    ReadonlyArray<Source>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const files = yield* fs.glob("**/*.json", { root });

    return yield* Effect.forEach(Arr.sort(files, Text.Order), (file) =>
      readSource(path.join(root, file)),
    );
  },
);

/**
 * The reason generation stopped. Invalid documents and malformed definitions
 * retain the Schema error. Duplicate IDs and missing references carry the
 * offending identifier.
 */
export type GenerationReason = Data.TaggedEnum<{
  InvalidDocument: { readonly cause: Schema.SchemaError };
  DuplicateDocument: { readonly id: string };
  UnresolvedReference: { readonly ref: string };
  InvalidDefinition: {
    readonly detail: string;
    readonly cause: Schema.SchemaError;
  };
  UnsupportedDefinition: { readonly detail: string };
}>;

const describe = Data.taggedEnum<GenerationReason>().$match({
  InvalidDocument: () => "Invalid Lexicon v1 document.",
  DuplicateDocument: ({ id }) => `Duplicate Lexicon ${id}.`,
  UnresolvedReference: ({ ref }) =>
    `Unresolved reference ${Formatter.formatJson(ref)}.`,
  InvalidDefinition: ({ detail }) => detail,
  UnsupportedDefinition: ({ detail }) => detail,
});

/**
 * The first generation failure. Inspect `location` for the source name or
 * definition path. Use `Effect.catchReason("LexiconGenerationError", ...)`
 * to handle a particular {@link GenerationReason}.
 */
export class GenerationError extends Data.TaggedError(
  "LexiconGenerationError",
)<{
  readonly location: string;
  readonly reason: GenerationReason;
}> {
  override get message() {
    return `${this.location}: ${describe(this.reason)}`;
  }
}

/**
 * The definition receiving a check. The path starts with the definition name
 * and uses the same segments as the `location` on {@link GenerationError}.
 * Object keys include `$type` only for records and tagged union members.
 * Scalar sites have no declared keys.
 */
export interface CheckSite {
  readonly id: string;
  readonly path: ReadonlyArray<string>;
  readonly kind: "string" | "integer" | "boolean" | "object";
  readonly mode: "json" | "cbor" | "params" | "param-item";
  readonly tagged: boolean;
  readonly declaredKeys: ReadonlyArray<string>;
}

/**
 * An application check created by {@link check}. During generation,
 * `resolve` converts the extension value into JSON arguments for the
 * named filter factory. Invalid arguments fail at the extension path.
 */
export interface Check {
  readonly on: CheckSite["kind"];
  readonly from: string;
  readonly name: string;
  readonly resolve: (
    value: Schema.Json,
    site: CheckSite,
  ) => Effect.Effect<
    ReadonlyArray<Schema.Json>,
    Schema.SchemaError | Cause.UnknownError | string
  >;
}

/**
 * Bind an `x-` property to an Effect Schema filter factory. Supply a trusted
 * module specifier relative to the generated file or a package name. The
 * generator decodes the property with `argument` and passes the decoded
 * value as a single argument. Use `args` to derive other JSON arguments.
 * Return `Result.succeed(args)` or `Result.fail(message)` from `args`.
 * A failure reports your message at the extension path. Use a message
 * safe to display. Unexpected exceptions produce a generic diagnostic.
 *
 * **Example** (Pass the declared keys to an application filter)
 *
 * ```ts
 * import { Result, Schema } from "effect";
 * import * as LexiconGenerator from "effect-atproto/lexicon-generator";
 *
 * const strict = LexiconGenerator.check({
 *   on: "object",
 *   argument: Schema.Literal(true),
 *   from: "./checks.js",
 *   name: "strictKeys",
 *   args: (_, site) => Result.succeed([site.declaredKeys]),
 * });
 * ```
 */
export const check = <A extends Schema.Json>(options: {
  readonly on: CheckSite["kind"];
  readonly argument: Schema.Decoder<A>;
  readonly from: string;
  readonly name: string;
  readonly args?: (
    value: A,
    site: CheckSite,
  ) => Result.Result<ReadonlyArray<Schema.Json>, string>;
}): Check => ({
  on: options.on,
  from: options.from,
  name: options.name,
  resolve: Effect.fnUntraced(function* (value, site) {
    if (!Schema.isSchema(options.argument))
      return yield* new Cause.UnknownError(
        options.argument,
        "Expected a Schema decoder.",
      );

    const decoded = yield* Schema.decodeEffect(options.argument)(value, {
      onExcessProperty: "error",
    });

    const { args } = options;

    if (args === undefined) return [decoded];

    const result = yield* Effect.fromResult(
      Result.try({
        try: () => args(decoded, site),
        catch: (cause) => new Cause.UnknownError(cause),
      }),
    );

    return yield* Effect.fromResult(result);
  }),
});

/**
 * Choose which schemas {@link generate} exports, how they decode JSON
 * and which application checks they apply.
 */
export interface GenerateOptions {
  /**
   * Export a `fragments` map of every object and string definition,
   * including definitions unused by any endpoint or collection. This also
   * allows a bundle containing only reusable definitions. Defaults to false.
   */
  readonly fragments?: boolean;
  /**
   * Keep JSON wire objects by default. Use `"native"` to decode bytes and
   * CID links in records, JSON bodies and fragments. Both modes encode
   * JSON and leave query parameters and CBOR messages unchanged.
   */
  readonly representation?: "json" | "native";
  /**
   * Register application filters with {@link check}, keyed by `x-` property.
   * No checks are registered by default. An unregistered extension on a
   * reachable definition fails generation.
   */
  readonly extensions?: Readonly<Record<`x-${string}`, Check>>;
}

/**
 * Compile named JSON sources and decoded documents into one TypeScript
 * module. Include all referenced documents in the same call. Generation
 * performs no file or network I/O. Invalid {@link GenerateOptions} fail
 * with a {@link GenerationError} at `options` or the binding name.
 *
 * The module exports `collections` for records and `endpoints` for XRPC
 * operations, each keyed by NSID. With `fragments: true`, access standalone
 * schemas by canonical reference, such as `fragments["com.example.defs#item"]`.
 * A `main` object or string uses the bare NSID. Fragments use JSON field
 * reference semantics, including the chosen representation and checks.
 * Subscription messages retain their separate CBOR codecs. Empty maps are
 * omitted. The module imports Effect, public SDK modules and any filter
 * factories used by registered checks.
 * The generator never loads those factories. Checks cannot validate query
 * defaults or inspect untagged CBOR objects during generation, so these
 * combinations are rejected.
 */
export const generate: (
  sources: ReadonlyArray<Source | Document>,
  options?: GenerateOptions,
) => Effect.Effect<string, GenerationError> = Effect.fn(
  "LexiconGenerator.generate",
)((sources, options) =>
  compile(sources, "package", options).pipe(
    Effect.mapError((issue) => new GenerationError(issue)),
  ),
);
