/**
 * Generate TypeScript collections and XRPC descriptors from local Lexicon
 * documents with {@link generate}. Use the generated module in your app.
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
  Data,
  Effect,
  FileSystem,
  Formatter,
  Path,
  type PlatformError,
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
 * Compile named JSON sources and decoded documents into one TypeScript
 * module. Include all referenced documents in the same call. Generation
 * performs no file or network I/O.
 *
 * The module exports `collections` for records and `endpoints` for XRPC
 * operations, each keyed by NSID and omitted when empty. It imports only
 * Effect and public SDK modules. Format and write the returned text in
 * your build script.
 */
export const generate: (
  sources: ReadonlyArray<Source | Document>,
) => Effect.Effect<string, GenerationError> = Effect.fn(
  "LexiconGenerator.generate",
)(function* (sources: ReadonlyArray<Source | Document>) {
  return yield* compile(sources, "package").pipe(
    Effect.mapError((issue) => new GenerationError(issue)),
  );
});
