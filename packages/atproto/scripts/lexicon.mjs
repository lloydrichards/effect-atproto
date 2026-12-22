import { Console, Effect } from "effect";
import { fileURLToPath } from "node:url";
import { GenerationError, generate } from "./lexicon/Generate.ts";

const root = new URL("../", import.meta.url);
const input = new URL("lexicons/", root);
const destination = new URL("src/RepoLexicons.ts", root);
const args = process.argv.slice(2);

const failed = (message, cause) =>
  new GenerationError({ location: fileURLToPath(destination), message, cause });

const run = Effect.gen(function* () {
  if (args.length !== 0 && (args.length !== 1 || args[0] !== "--check"))
    return yield* failed("Usage: bun run lexicon:generate [--check]");

  const files = new Bun.Glob("*.json").scanSync({
    cwd: fileURLToPath(input),
    absolute: true,
  });

  const sources = yield* Effect.forEach(Array.from(files), (name) =>
    Effect.tryPromise({
      try: () => Bun.file(name).text(),
      catch: (cause) => failed(`Could not read ${name}.`, cause),
    }).pipe(Effect.map((contents) => ({ name, contents }))),
  );

  const source = yield* generate(sources);

  const formatted = Bun.spawnSync(
    ["oxfmt", `--stdin-filepath=${fileURLToPath(destination)}`],
    { cwd: fileURLToPath(root), stdin: new TextEncoder().encode(source) },
  );

  if (formatted.exitCode !== 0)
    return yield* failed(
      `Could not format generated code. ${formatted.stderr.toString()}`,
    );

  const output = formatted.stdout.toString();

  if (args[0] === "--check") {
    const current = yield* Effect.tryPromise({
      try: () => Bun.file(destination).text(),
      catch: (cause) =>
        failed(
          "Generated module is missing. Run bun run lexicon:generate.",
          cause,
        ),
    });

    if (current !== output)
      return yield* failed(
        "Generated module is stale. Run bun run lexicon:generate.",
      );

    return;
  }

  yield* Effect.tryPromise({
    try: () => Bun.write(destination, output),
    catch: (cause) => failed("Could not write the generated module.", cause),
  });
}).pipe(
  Effect.catch((failure) =>
    Console.error(failure).pipe(
      Effect.andThen(
        Effect.sync(() => {
          process.exitCode = 1;
        }),
      ),
    ),
  ),
);

await Effect.runPromise(run);
