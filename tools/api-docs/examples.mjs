import { BunFileSystem, BunPath, BunRuntime } from "@effect/platform-bun";
import {
  Array as Arr,
  Console,
  Effect,
  FileSystem,
  Path,
  String as Text,
} from "effect";
import ts from "typescript";
import sdk from "../../packages/effect-atproto/package.json" with { type: "json" };

const root = "apps/docs/app/content";

const fence =
  /^```(?:ts|typescript)(?:[ \t][^\n]*)?\r?\n([\s\S]*?)^```[ \t]*\r?$/gmu;

function checkPage(page, mdx) {
  // The site and SDK ship together. The SDK requires an exact Effect peer.
  for (const [install] of Text.matchAll(
    mdx,
    /^npm install .*effect-atproto.*$/gmu,
  )) {
    const peer = sdk.peerDependencies.effect;
    const packages = Text.split(install, " ");

    if (
      !Arr.contains(packages, "effect-atproto@latest") ||
      Arr.some(packages, (name) => Text.startsWith(name, "effect-atproto/")) ||
      !Arr.contains(packages, "effect@" + peer)
    )
      return Effect.fail(
        `Use effect-atproto@latest and effect@${peer} in ${page}`,
      );
  }

  return Effect.succeed(snippets(page, mdx));
}

function snippets(page, mdx) {
  const blocks = [...Text.matchAll(mdx, fence)];

  // The reference also has fenced signatures. Only examples are programs.
  const reference = /[\\/]reference[\\/]generated[\\/]/u.test(page);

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

    const [, file, project] =
      /^`{3}(?:ts|typescript) file="([\w-]+\.m?ts)"(?: project="([\w-]+)")?/u.exec(
        match[0],
      ) ?? [];

    return { page, project, file, code: Text.repeat("\n", line) + match[1] };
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
  const exists = host.fileExists.bind(host);
  const directory = host.directoryExists.bind(host);

  const folders = new Set(
    Arr.map([...examples.values()], ({ folder }) => ts.sys.resolvePath(folder)),
  );

  // Only guides that opt into the same project share a directory.
  host.directoryExists = (name) => folders.has(name) || directory(name);
  host.fileExists = (name) => examples.has(name) || exists(name);

  host.readFile = (name) => examples.get(name)?.code ?? read(name);

  const program = ts.createProgram([...examples.keys()], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  let message = ts.formatDiagnostics(diagnostics, host);

  // TypeScript reports filenames relative to the workspace.
  for (const [name, { page }] of examples) {
    const relative = Text.slice(name, host.getCurrentDirectory().length + 1);

    message = Text.replaceAll(message, relative, page);
  }

  return message;
}

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;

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
    const page = paths.join(root, path);

    return fs
      .readFileString(page)
      .pipe(Effect.flatMap((mdx) => checkPage(page, mdx)));
  });

  // Virtual modules beside feed.ts resolve the same relative imports as the tutorial.
  const files = Arr.flatten(blocks);

  const examples = new Map(
    Arr.map(files, (block, index) => {
      const folder = block.project
        ? paths.join(root, block.project)
        : block.page;

      const file = block.file
        ? paths.join(folder, block.file)
        : paths.join("apps/docs/app/examples", `snippet-${index}.mts`);

      return [ts.sys.resolvePath(file), { ...block, folder }];
    }),
  );

  if (!examples.size)
    return yield* Effect.fail("No TypeScript examples found in " + root);

  if (examples.size !== files.length)
    return yield* Effect.fail(
      "Duplicate TypeScript filename in a guide or shared project",
    );

  const issues = check(examples);

  if (issues) return yield* Effect.fail(issues);

  return yield* Console.log(
    `Checked ${examples.size} TypeScript examples in the introduction, tutorials, how-to guides and API reference.`,
  );
});

BunRuntime.runMain(
  run.pipe(Effect.provide([BunFileSystem.layer, BunPath.layer])),
);
