import {
  BunFileSystem,
  BunPath,
  BunRuntime,
  BunStdio,
} from "@effect/platform-bun";
import { Data, Effect, FileSystem, Path, Stdio } from "effect";
import { GenerationError, readDirectory } from "../src/LexiconGenerator.ts";
import { compile } from "../src/internal/lexiconGenerator.ts";

class BuildError extends Data.TaggedError("BuildError") {}

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const args = yield* (yield* Stdio.Stdio).args;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("../", import.meta.url));

  const destination = path.join(root, "src", "internal", "RepoLexicons.ts");
  const sources = yield* readDirectory(path.join(root, "lexicons"));

  const source = yield* compile(sources, "internal").pipe(
    Effect.mapError((issue) => new GenerationError(issue)),
  );

  // The destination may be in a directory ignored by the formatter.
  const formatted = Bun.spawnSync(["oxfmt", "--stdin-filepath=Lexicons.ts"], {
    cwd: root,
    stdin: new TextEncoder().encode(source),
  });

  if (formatted.exitCode !== 0 || !formatted.stdout.length)
    return yield* new BuildError({
      message: `Could not format generated code. ${formatted.stderr.toString()}`,
    });

  const output = formatted.stdout.toString();

  if (args.includes("--check")) {
    const current = yield* fs.readFileString(destination);

    return yield* current === output
      ? Effect.void
      : new BuildError({
          message: "Generated module is stale. Run bun run lexicon:generate.",
        });
  }

  return yield* fs.writeFileString(destination, output);
});

BunRuntime.runMain(
  run.pipe(
    Effect.provide([BunFileSystem.layer, BunPath.layer, BunStdio.layer]),
  ),
);
