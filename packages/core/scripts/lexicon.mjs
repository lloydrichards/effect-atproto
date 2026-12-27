import { BunFileSystem, BunRuntime, BunStdio } from "@effect/platform-bun";
import { Effect, FileSystem, Stdio } from "effect";
import { fileURLToPath } from "node:url";
import { GenerationError, generate } from "./lexicon/Generate.ts";

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const args = yield* (yield* Stdio.Stdio).args;
  const root = new URL("../", import.meta.url);

  const destination = fileURLToPath(
    new URL("src/internal/RepoLexicons.ts", root),
  );

  /** @param {string} message @param {unknown} [cause] */
  const failed = (message, cause) =>
    new GenerationError({ location: destination, message, cause });

  if (args.length !== 0 && (args.length !== 1 || args[0] !== "--check"))
    return yield* failed("Usage: bun run lexicon:generate [--check]");

  const input = new URL("lexicons/", root);
  const files = yield* fs.glob("*.json", { root: fileURLToPath(input) });

  const sources = yield* Effect.forEach(files, (file) => {
    const name = fileURLToPath(input) + file;

    return fs.readFileString(name).pipe(
      Effect.mapError((cause) => failed(`Could not read ${name}.`, cause)),
      Effect.map((contents) => ({ name, contents })),
    );
  });

  const source = yield* generate(sources, "internal");

  const formatted = Bun.spawnSync(
    ["oxfmt", `--stdin-filepath=${destination}`],
    { cwd: fileURLToPath(root), stdin: new TextEncoder().encode(source) },
  );

  if (formatted.exitCode !== 0 || !formatted.stdout.length)
    return yield* failed(
      `Could not format generated code. ${formatted.stderr.toString()}`,
    );

  const output = formatted.stdout.toString();

  if (args[0] === "--check") {
    const current = yield* fs
      .readFileString(destination)
      .pipe(
        Effect.mapError((cause) =>
          failed(
            "Generated module is missing. Run bun run lexicon:generate.",
            cause,
          ),
        ),
      );

    return yield* current === output
      ? Effect.void
      : failed("Generated module is stale. Run bun run lexicon:generate.");
  }

  return yield* fs
    .writeFileString(destination, output)
    .pipe(
      Effect.mapError((cause) =>
        failed("Could not write the generated module.", cause),
      ),
    );
});

BunRuntime.runMain(
  run.pipe(Effect.provide([BunFileSystem.layer, BunStdio.layer])),
);
