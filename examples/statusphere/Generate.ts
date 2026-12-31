import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Data, Effect, FileSystem, Stdio } from "effect";
import { ChildProcess } from "effect/process";
import * as LexiconGenerator from "effect-atproto/lexicon-generator";

class BuildError extends Data.TaggedError("BuildError")<{
  readonly message: string;
}> {}

const output = "Lexicons.ts";

const build = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const args = yield* (yield* Stdio.Stdio).args;

  const source = yield* LexiconGenerator.readDirectory("lexicons").pipe(
    Effect.flatMap(LexiconGenerator.generate),
  );

  const draft = yield* fs.makeTempFileScoped({ directory: ".", suffix: ".ts" });
  yield* fs.writeFileString(draft, source);

  const formatter = yield* ChildProcess.make("oxfmt", [draft], {
    stderr: "inherit",
    forceKillAfter: "1 second",
  });

  if ((yield* formatter.exitCode) !== 0)
    return yield* new BuildError({ message: "Could not format Lexicons.ts." });

  const code = yield* fs.readFileString(draft);

  if (args.includes("--check")) {
    const current = yield* fs.readFileString(output);

    return yield* current === code
      ? Effect.void
      : new BuildError({
          message: "Lexicons.ts is stale. Run bun run lexicon:generate.",
        });
  }

  return yield* fs.writeFileString(output, code);
});

BunRuntime.runMain(
  build.pipe(Effect.scoped, Effect.provide(BunServices.layer)),
);
