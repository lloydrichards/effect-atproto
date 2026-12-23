import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import {
  Array as Arr,
  FileSystem,
  Effect,
  Option,
  Schema,
  String as Text,
} from "effect";
import { fileURLToPath } from "node:url";
import GithubSlugger from "github-slugger";
import ts from "typescript";
import { serviceMembers } from "./services.mjs";

// Run in packages/atproto after compiling the SDK and running docgen.
const output = fileURLToPath(
  new URL("../../apps/docs/app/content/reference/generated/", import.meta.url),
);

const program = ts.createProgram(["src/index.ts"], {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.NodeNext,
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

function markdown(text, name) {
  const overview = text.split(" overview\n")[1]?.split("\n---")[0]?.trim();
  const body = text.split("\n# utils\n")[1];

  if (!body || !overview)
    throw new Error("Unexpected docgen output in " + name);

  return { overview, sections: body.trim().split(/\n(?=## )/u) };
}

function resolveSection(source, section, declaration, modules) {
  const name = section.split(/[ \n]/u)[1];

  const symbol = Option.getOrUndefined(
    Arr.findFirst(
      checker.getExportsOfModule(checker.getSymbolAtLocation(source)),
      (s) => s.name === name,
    ),
  );

  if (!symbol) throw new Error("Unknown export " + name);

  if (symbol.flags & ts.SymbolFlags.Alias) {
    const owner = checker
      .getAliasedSymbol(symbol)
      .declarations[0].getSourceFile();

    const origin = markdown(
      modules.get(Text.split(owner.fileName, "/").at(-1)),
      name,
    );

    const original = Option.getOrUndefined(
      Arr.findFirst(origin.sections, (s) => s.split(/[ \n]/u)[1] === name),
    );

    if (!original) throw new Error("Missing declaration for " + name);

    return original.trim();
  }

  return Arr.join(
    Arr.filter(
      [section.trim(), serviceMembers(source, name, declaration)],
      Boolean,
    ),
    "\n\n",
  );
}

function page({ name, namespace, imports }, modules, types) {
  const source = program.getSourceFile("src/" + name + ".ts");
  const file = "dist/" + name + ".d.ts";

  const declaration = ts.createSourceFile(file, types, ts.ScriptTarget.Latest);

  const { overview, sections } = markdown(modules.get(name + ".ts"), name);
  const bindings = namespace ? [namespace, ...imports] : imports;
  const direct = Arr.map(imports, (item) => item.replace(/^type /u, ""));

  const members = Arr.filter(
    sections,
    (s) => namespace || direct.includes(s.split(/[ \n]/u)[1]),
  );

  const exported = checker.getExportsOfModule(
    checker.getSymbolAtLocation(source),
  );

  const expected = namespace
    ? Arr.map(
        Arr.filter(
          exported,
          (s) =>
            !Arr.some(
              s.getJsDocTags(checker),
              (tag) => tag.name === "internal",
            ),
        ),
        (s) => s.name,
      )
    : direct;

  for (const symbol of expected) {
    if (!Arr.some(members, (s) => s.split(/[ \n]/u)[1] === symbol))
      throw new Error(`Missing ${name}.${symbol}`);
  }

  const body = Arr.join(
    Arr.map(members, (s) => resolveSection(source, s, declaration, modules)),
    "\n\n",
  );

  const names =
    bindings.length > 3
      ? "\n  " + Arr.join(bindings, ",\n  ") + ",\n"
      : " " + Arr.join(bindings, ", ") + " ";

  const mdx = `# ${name}\n\n${overview}\n\n\`\`\`ts\nimport {${names}} from "effect-atproto";\n\`\`\`\n\n${body}\n`;
  const slugger = new GithubSlugger();
  const headings = Text.matchAll(mdx, /^(#{1,3}) (.+)$/gmu);

  let owner = name;

  const symbols = Arr.drop(
    Arr.map(headings, ([, level, title]) => {
      if (level === "##") owner = Text.split(title, " ")[0];

      return {
        title: level === "###" && owner !== name ? owner + "." + title : title,
        id: slugger.slug(title),
      };
    }),
    1,
  );

  return { title: name, slug: "reference/" + name.toLowerCase(), symbols, mdx };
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

  const index = Arr.map(pages, ({ title, slug, symbols }) => ({
    title,
    slug,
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
