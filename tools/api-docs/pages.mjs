import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import {
  Array as Arr,
  FileSystem,
  Effect,
  Schema,
  String as Text,
} from "effect";
import { fileURLToPath } from "node:url";
import { parseModule, linkPages, renderPage } from "./markdown.mjs";
import { expandSignature } from "./signatures.mjs";
import ts from "typescript";
import { layout } from "./layout.mjs";
import { serviceMembers } from "./services.mjs";
import distribution from "../../packages/effect-atproto/package.json" with { type: "json" };
import core from "../../packages/core/package.json" with { type: "json" };
import oauth from "../../packages/oauth/package.json" with { type: "json" };
import oauthDocs from "../../packages/oauth/docgen.json" with { type: "json" };
import bsky from "../../packages/bsky/package.json" with { type: "json" };
import coreDocs from "../../packages/core/docgen.json" with { type: "json" };
import bskyDocs from "../../packages/bsky/docgen.json" with { type: "json" };

const packages = Arr.map(
  [
    [core, coreDocs, distribution.name],
    [oauth, oauthDocs, distribution.name + "/oauth"],
    [bsky, bskyDocs, distribution.name + "/bsky"],
  ],
  ([sdk, docs, name]) => ({
    name,
    root: fileURLToPath(
      new URL("../../" + sdk.repository.directory + "/", import.meta.url),
    ),
    ...docs,
  }),
);

const output = fileURLToPath(
  new URL("../../apps/docs/app/content/reference/generated/", import.meta.url),
);

// The build-time generator is available only from its own subpath.
const generator = {
  name: "LexiconGenerator",
  imports: [
    "Document",
    "DocumentFromJsonString",
    "readSource",
    "readDirectory",
    "generate",
    "type GenerateOptions",
    "check",
    "type Check",
    "type CheckSite",
    "GenerationError",
    "type GenerationReason",
    "type Source",
  ],
  packageName: distribution.name + "/lexicon-generator",
};

const program = ts.createProgram(
  [
    ...Arr.map(packages, ({ root }) => root + "src/index.ts"),
    packages[0].root + "src/LexiconGenerator.ts",
    packages[1].root + "src/BrowserOAuth.ts",
    packages[1].root + "src/NodeOAuth.ts",
  ],
  {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    types: [],
  },
);

const diagnostics = ts.getPreEmitDiagnostics(program);

if (diagnostics.length)
  throw new Error(
    ts.formatDiagnostics(
      diagnostics,
      ts.createCompilerHost(program.getCompilerOptions()),
    ),
  );

const checker = program.getTypeChecker();

function publicModules(root) {
  const entry = program.getSourceFile(root + "src/index.ts");

  return Arr.reduce(entry.statements, new Map(), (modules, statement) => {
    if (!ts.isExportDeclaration(statement) || !statement.exportClause)
      throw new Error(
        "Expected an explicit SDK re-export: " + statement.getText(entry),
      );

    const name = statement.moduleSpecifier.text.slice(2, -3);
    const item = modules.get(name) ?? { name, imports: [] };
    const clause = statement.exportClause;

    if (ts.isNamespaceExport(clause)) {
      item.namespace = clause.name.text;
    } else {
      for (const element of clause.elements) {
        const prefix =
          statement.isTypeOnly || element.isTypeOnly ? "type " : "";

        item.imports.push(prefix + element.name.text);
      }
    }

    return modules.set(name, item);
  }).values();
}

function getModule(modules, file) {
  const text = modules.get(file);

  if (!text) throw new Error("Missing docgen output for " + file);

  return parseModule(text, file);
}

function publicSymbols(source, definition, sections, direct) {
  const exported = checker.getExportsOfModule(
    checker.getSymbolAtLocation(source),
  );

  const visible = Arr.filter(
    exported,
    (symbol) =>
      (definition.namespace || direct.includes(symbol.name)) &&
      !Arr.some(symbol.getJsDocTags(checker), (tag) => tag.name === "internal"),
  );

  const symbols = new Map(Arr.map(visible, (symbol) => [symbol.name, symbol]));

  for (const key of definition.namespace ? symbols.keys() : direct) {
    if (
      !Arr.some(sections, (section) => section.name === key) ||
      !symbols.has(key)
    )
      throw new Error(`Missing ${definition.name}.${key}`);
  }

  return symbols;
}

function originalsFor(symbol, section, modules) {
  if (!(symbol.flags & ts.SymbolFlags.Alias))
    return { symbol, originals: [section] };

  const target = checker.getAliasedSymbol(symbol);
  const owner = target.declarations[0].getSourceFile();
  const origin = getModule(modules, Text.split(owner.fileName, "/").at(-1));

  const originals = Arr.filter(
    origin.sections,
    (item) => item.name === target.name,
  );

  if (!originals.length)
    throw new Error("Missing declaration for " + section.name);

  return { symbol: target, originals };
}

function importsFor({ namespace, imports }, packageName) {
  const bindings = namespace ? [namespace, ...imports] : imports;

  const names =
    bindings.length > 3
      ? "\n  " + Arr.join(bindings, ",\n  ") + ",\n"
      : " " + Arr.join(bindings, ", ") + " ";

  return "```ts\nimport {" + names + '} from "' + packageName + '";\n```';
}

function page(sdk, definition, modules, types) {
  const { name, imports } = definition;
  const source = program.getSourceFile(sdk.root + "src/" + name + ".ts");
  const file = sdk.root + "dist/" + name + ".d.ts";
  const declaration = ts.createSourceFile(file, types, ts.ScriptTarget.Latest);

  const { overview, sections } = getModule(modules, name + ".ts");

  // An overview attached to an implementation-only import disappears with it.
  if (
    Text.includes(overview, "## Quickstart") &&
    !Text.includes(types, "## Quickstart")
  )
    throw new Error(
      `Missing overview in ${file}. Leave a blank line before the first import in ${name}.ts.`,
    );

  const direct = Arr.map(imports, (item) => Text.replace(item, /^type /u, ""));
  const symbols = publicSymbols(source, definition, sections, direct);
  const owners = new Set([source]);

  const members = Arr.flatMap(sections, (section) => {
    const exported = symbols.get(section.name);

    if (!exported) return [];

    const { symbol, originals } = originalsFor(exported, section, modules);
    const owner = symbol.declarations[0].getSourceFile();
    owners.add(owner);

    return Arr.map(originals, (item) => {
      const body = expandSignature(item, symbol, checker);

      const service = serviceMembers(owner, item, declaration, {
        checker,
        srcLink: sdk.srcLink,
      });

      return {
        ...item,
        body: Arr.join(Arr.filter([body, service], Boolean), "\n\n"),
      };
    });
  });

  const references = new Map(
    Arr.flatMap([...owners], (owner) =>
      Arr.map(
        [
          ...Text.matchAll(
            owner.text,
            /\{@link\s+([^\s}]+)(?:\s+([^}]+))?\}/gu,
          ),
        ],
        ([, target, label]) => [label ?? target, target],
      ),
    ),
  );

  const packageName = definition.packageName ?? sdk.name;

  const rendered = renderPage({
    name,
    imports: importsFor(definition, packageName),
    overview,
    ...layout(name, members),
  });

  return { ...rendered, packageName, direct, references };
}

const packagePages = Effect.fnUntraced(
  function* (/** @type {typeof packages[number]} */ sdk) {
    const fs = yield* FileSystem.FileSystem;
    const directory = sdk.root + sdk.outDir + "/modules/";
    const filenames = yield* fs.readDirectory(directory);

    const modules = new Map(
      yield* Effect.forEach(
        Arr.filter(filenames, (file) => Text.endsWith(file, ".ts.md")),
        (file) =>
          fs
            .readFileString(`${directory}${file}`)
            .pipe(Effect.map((text) => [Text.slice(file, 0, -3), text])),
      ),
    );

    const entries = [...publicModules(sdk.root)];

    if (sdk.name === distribution.name) entries.push(generator);

    if (sdk.name === distribution.name + "/oauth")
      entries.push(
        {
          name: "BrowserOAuth",
          imports: ["layer", "BrowserSession", "type Options"],
          packageName: sdk.name + "/browser",
        },
        {
          name: "NodeOAuth",
          imports: ["layer", "Store", "type Options", "Grant"],
          packageName: sdk.name + "/node",
        },
      );

    return yield* Effect.forEach(entries, (item) =>
      fs
        .readFileString(sdk.root + "dist/" + item.name + ".d.ts")
        .pipe(Effect.map((types) => page(sdk, item, modules, types))),
    );
  },
);

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pages = Arr.flatten(yield* Effect.forEach(packages, packagePages));
  linkPages(pages);

  const index = Arr.map(
    pages,
    ({ title, slug, packageName, description, symbols }) => ({
      title,
      packageName,
      slug,
      description,
      symbols,
    }),
  );

  const json = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Unknown, { space: 2 }),
  )(index);

  const files = new Map(
    Arr.map(pages, ({ title, mdx }) => [title.toLowerCase() + ".mdx", mdx]),
  );

  if (files.size !== pages.length)
    return yield* Effect.fail("Duplicate API module slug");

  files.set("index.json", json + "\n");
  yield* fs.makeDirectory(output, { recursive: true });
  yield* Effect.forEach(files, ([file, contents]) =>
    fs.writeFileString(output + file, contents),
  );
  const previous = yield* fs.readDirectory(output);

  return yield* Effect.forEach(
    Arr.filter(
      previous,
      (file) => Text.endsWith(file, ".mdx") && !files.has(file),
    ),
    (file) => fs.remove(output + file),
    { discard: true },
  );
});

BunRuntime.runMain(run.pipe(Effect.provide(BunFileSystem.layer)));
