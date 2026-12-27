import {
  BunFileSystem,
  BunPath,
  BunRuntime,
  BunStdio,
} from "@effect/platform-bun";
import { Effect, FileSystem, Path, Stdio, String as Text } from "effect";
import { GenerationError, generate } from "./lexicon/Generate.ts";

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const args = yield* (yield* Stdio.Stdio).args;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("../", import.meta.url));

  const check = args.at(-1) === "--check";
  const paths = check ? args.slice(0, -1) : args;

  const [
    input = path.join(root, "lexicons"),
    destination = path.join(root, "src", "internal", "RepoLexicons.ts"),
  ] = paths;

  /** @param {string} detail @param {unknown} [cause] */
  const failed = (detail, cause) =>
    new GenerationError({ location: destination, detail, cause });

  if (
    paths.length !== 0 &&
    (paths.length !== 2 || !Text.endsWith(destination, ".ts"))
  )
    return yield* failed(
      "Usage: bun run lexicon:generate [directory output.ts] [--check]",
    );

  const files = yield* fs.glob("**/*.json", { root: input });

  const sources = yield* Effect.forEach(files, (file) => {
    const name = path.join(input, file);

    return fs.readFileString(name).pipe(
      Effect.mapError((cause) => failed(`Could not read ${name}.`, cause)),
      Effect.map((contents) => ({ name, contents })),
    );
  });

  const source = yield* generate(
    sources,
    paths.length === 0 ? "internal" : "package",
  );

  // The destination may be in a directory ignored by the formatter.
  const formatted = Bun.spawnSync(["oxfmt", "--stdin-filepath=Lexicons.ts"], {
    cwd: root,
    stdin: new TextEncoder().encode(source),
  });

  if (formatted.exitCode !== 0 || !formatted.stdout.length)
    return yield* failed(
      `Could not format generated code. ${formatted.stderr.toString()}`,
    );

  const output = formatted.stdout.toString();

  if (check) {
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
  run.pipe(
    Effect.provide([BunFileSystem.layer, BunPath.layer, BunStdio.layer]),
  ),
);
