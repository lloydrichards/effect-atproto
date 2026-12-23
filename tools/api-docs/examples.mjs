import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import {
  Array as Arr,
  Console,
  Effect,
  FileSystem,
  String as Text,
} from "effect";
import ts from "typescript";

const root = "apps/docs/app/content";

const fence =
  /^```(?:ts|typescript)(?:[ \t][^\n]*)?\r?\n([\s\S]*?)^```[ \t]*\r?$/gmu;

function snippets(page, mdx) {
  const blocks = [...Text.matchAll(mdx, fence)];

  // The reference also has fenced signatures. Only examples are programs.
  const reference = Text.includes(page, "/reference/generated/");

  const examples = reference
    ? Arr.filter(blocks, (match) =>
        /\*\*Example\*\*[^\n]*\n+$/u.test(Text.slice(mdx, 0, match.index)),
      )
    : blocks;

  if (reference) {
    const hasQuickstart = Arr.some(
      Text.split(mdx, /^## /mu),
      (section) =>
        Text.startsWith(section, "Quickstart\n") &&
        Arr.some(examples, (match) => Text.includes(section, match[0])),
    );

    if (!hasQuickstart)
      throw new Error(`Missing TypeScript quickstart example in ${page}`);
  }

  return Arr.map(examples, (match) => {
    // Pad each snippet to preserve its original MDX line numbers.
    const line = Text.split(Text.slice(mdx, 0, match.index), "\n").length;

    return { page, code: Text.repeat("\n", line) + match[1] };
  });
}

function check(examples) {
  const options = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    noEmit: true,
    types: ["node"],
  };

  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);

  host.readFile = (name) => examples.get(name)?.code ?? read(name);

  const program = ts.createProgram([...examples.keys()], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  let message = ts.formatDiagnostics(diagnostics, host);

  for (const [name, { page }] of examples) {
    message = Text.replaceAll(message, name, page);
  }

  return message;
}

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  const pages = yield* fs.glob(
    [
      "overview.mdx",
      "tutorials/**/*.mdx",
      "how-to/**/*.mdx",
      "reference/generated/*.mdx",
    ],
    {
      root,
    },
  );

  const blocks = yield* Effect.forEach(pages, (path) => {
    const page = root + "/" + path;

    return fs
      .readFileString(page)
      .pipe(Effect.map((mdx) => snippets(page, mdx)));
  });

  // Virtual modules beside feed.ts resolve the same relative imports as the tutorial.
  const examples = new Map(
    Arr.map(Arr.flatten(blocks), (block, index) => [
      "apps/docs/app/examples/snippet-" + index + ".mts",
      block,
    ]),
  );

  if (!examples.size)
    return yield* Effect.fail("No TypeScript examples found in " + root);

  const issues = check(examples);

  if (issues) return yield* Effect.fail(issues);

  return yield* Console.log(
    `Checked ${examples.size} TypeScript examples in the introduction, tutorials, how-to guides and API reference.`,
  );
});

BunRuntime.runMain(run.pipe(Effect.provide(BunFileSystem.layer)));
