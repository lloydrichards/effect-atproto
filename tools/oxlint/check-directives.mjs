import { Array as Arr, Effect, Record as Rec, String as Text } from "effect";
import { parseSync } from "vite-plus";
import baseline from "./inline-directive-baseline.json" with { type: "json" };

const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const disableDirective = /^(?:oxlint|eslint)-disable(?:-(next-line|line))?\b/u;

function getSuppressions(path, source) {
  const { comments } = parseSync(path, source);

  return Arr.flatMap(comments, (comment) => {
    const directive = Text.trim(comment.value);
    const match = disableDirective.exec(directive);

    if (!match) return [];

    const preceding = source.slice(0, comment.start);
    const following = source.slice(comment.end).split("\n", 2);
    const line = preceding.split("\n").length;
    let target;

    if (match[1] === "next-line") target = following[1];

    if (match[1] === "line") {
      target = preceding.slice(preceding.lastIndexOf("\n") + 1) + following[0];
    }

    const key =
      target === undefined ? directive : `${directive}\n${Text.trim(target)}`;

    return [{ line, key }];
  });
}

const listed = Bun.spawnSync(
  ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { stderr: "inherit" },
);

if (listed.exitCode !== 0) process.exit(1);

const paths = new Set(
  Arr.filter(Text.split(listed.stdout.toString(), "\0"), (path) =>
    sourceExtension.test(path),
  ),
);

const allowedByPath = new Map(Rec.toEntries(baseline));

await Effect.runPromise(
  Effect.forEach(
    paths,
    (path) =>
      Effect.gen(function* () {
        const file = Bun.file(path);

        const exists = yield* Effect.tryPromise({
          try: () => file.exists(),
          catch: (cause) => ({ path, cause }),
        });

        if (!exists) return;

        const allowed = allowedByPath.get(path) ?? [];

        const source = yield* Effect.tryPromise({
          try: () => file.text(),
          catch: (cause) => ({ path, cause }),
        });

        for (const { line, key } of getSuppressions(path, source)) {
          const match = allowed.indexOf(key);

          if (match !== -1) {
            allowed.splice(match, 1);
            continue;
          }

          process.stderr.write(
            `${path}:${line}: New inline lint suppression. Fix the finding or propose a scoped override in tools/oxlint.rules.ts.\n`,
          );
          process.exitCode = 1;
        }
      }),
    { discard: true },
  ),
);

for (const [path, remaining] of allowedByPath) {
  for (const key of remaining) {
    process.stderr.write(`${path}: Stale lint suppression: ${key}\n`);
    process.exitCode = 1;
  }
}
