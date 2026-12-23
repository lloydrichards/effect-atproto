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

// Run in packages/atproto after compiling the SDK and running docgen.
const output = fileURLToPath(
  new URL("../../apps/docs/app/content/reference/generated/", import.meta.url),
);

const program = ts.createProgram(["src/index.ts"], {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.NodeNext,
  strict: true,
  types: [],
});

const checker = program.getTypeChecker();
const entry = program.getSourceFile("src/index.ts");

function publicModules() {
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

function importsFor({ namespace, imports }) {
  const bindings = namespace ? [namespace, ...imports] : imports;

  const names =
    bindings.length > 3
      ? "\n  " + Arr.join(bindings, ",\n  ") + ",\n"
      : " " + Arr.join(bindings, ", ") + " ";

  return "```ts\nimport {" + names + '} from "effect-atproto";\n```';
}

function page(definition, modules, types) {
  const { name, imports } = definition;
  const source = program.getSourceFile("src/" + name + ".ts");
  const file = "dist/" + name + ".d.ts";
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
      const service = serviceMembers(owner, item.name, declaration, checker);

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

  const rendered = renderPage({
    name,
    imports: importsFor(definition),
    overview,
    ...layout(name, members),
  });

  return { ...rendered, direct, references };
}

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = ".cache/docgen/modules/";
  const filenames = yield* fs.readDirectory(directory);

  const modules = new Map(
    yield* Effect.forEach(
      Arr.filter(filenames, (file) => Text.endsWith(file, ".ts.md")),
      (file) =>
        fs
          .readFileString(`.cache/docgen/modules/${file}`)
          .pipe(Effect.map((text) => [Text.slice(file, 0, -3), text])),
    ),
  );

  const pages = yield* Effect.forEach(publicModules(), (item) =>
    fs
      .readFileString("dist/" + item.name + ".d.ts")
      .pipe(Effect.map((types) => page(item, modules, types))),
  );

  linkPages(pages);

  const index = Arr.map(pages, ({ title, slug, description, symbols }) => ({
    title,
    slug,
    description,
    symbols,
  }));

  const json = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Unknown, { space: 2 }),
  )(index);

  const files = new Map(
    Arr.map(pages, ({ title, mdx }) => [title.toLowerCase() + ".mdx", mdx]),
  );

  files.set("index.json", json + "\n");
  yield* fs.makeDirectory(output, { recursive: true });
  yield* Effect.forEach(files, ([file, contents]) =>
    fs.writeFileString(output + file, contents),
  );
  const previous = yield* fs.readDirectory(output);
  yield* Effect.forEach(
    Arr.filter(
      previous,
      (file) => Text.endsWith(file, ".mdx") && !files.has(file),
    ),
    (file) => fs.remove(output + file),
  );
});

BunRuntime.runMain(run.pipe(Effect.provide(BunFileSystem.layer)));
