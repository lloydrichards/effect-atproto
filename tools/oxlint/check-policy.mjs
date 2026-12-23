import { boundaryTargets } from "../../oxlint.policy.ts";
import { Array as Arr, Effect, Option, Schema, String as Text } from "effect";
import { verifyNative } from "./native.ts";
import { hostSites } from "./permissions.ts";

const fixtures = "tools/oxlint/fixtures";

const result = Bun.spawnSync(
  [
    "oxlint",
    "--disable-nested-config",
    "-c",
    "oxlint.policy.ts",
    "--format=json",
    ...boundaryTargets,
    fixtures,
  ],
  { stderr: "inherit" },
);

// The deliberately invalid fixtures must fail, even on a clean tree.
if (result.exitCode !== 1) {
  process.stderr.write(result.stdout);
  process.stderr.write("Expected lint policy fixture diagnostics.\n");
  process.exit(1);
}

const report = Schema.fromJsonString(
  Schema.Struct({
    diagnostics: Schema.Array(
      Schema.Struct({
        filename: Schema.String,
        code: Schema.optionalKey(Schema.String),
        message: Schema.String,
        labels: Schema.NonEmptyArray(
          Schema.Struct({
            span: Schema.Struct({
              line: Schema.Int,
              column: Schema.Int,
              offset: Schema.Int,
            }),
          }),
        ),
      }),
    ),
  }),
);

const decoded = Schema.decodeOption(report)(result.stdout.toString());

if (Option.isNone(decoded)) {
  // Oxlint can report configuration and plugin failures as plain text.
  process.stderr.write(result.stdout);
  process.exit(1);
}

/** @type {Map<string, Array<string>>} */
const remaining = new Map();

const required = [
  "boundaries.test.ts",
  "browser.ts",
  "cli.ts",
  "entry.ts",
  "definition.ts",
  "oauth.ts",
  "issuer.ts",
  "peer.ts",
  "support.ts",
  "transport.ts",
];

const readExpectations = Effect.forEach(
  required,
  (file) =>
    Effect.gen(function* () {
      const path = `${fixtures}/${file}`;
      const fixture = Bun.file(path);

      if (
        !(yield* Effect.tryPromise({
          try: () => fixture.exists(),
          catch: (cause) => ({ path, cause }),
        }))
      ) {
        process.stderr.write(`Missing required policy fixture: ${path}\n`);
        process.exit(1);
      }

      const source = yield* Effect.tryPromise({
        try: () => fixture.text(),
        catch: (cause) => ({ path, cause }),
      });

      const expected = Arr.flatMap(Text.split(source, "\n"), (line, index) => {
        const rules = Text.split(line, "// expect ")[1];

        return rules
          ? Arr.map(Text.split(rules, " "), (rule) => `${rule} ${index + 1}`)
          : [];
      });

      remaining.set(path, expected);
    }),
  { discard: true },
);

await Effect.runPromise(readExpectations);

const diagnostics = decoded.value.diagnostics;

const hosts = verifyNative(
  [
    ...hostSites,
    {
      file: fixtures + "/entry.ts",
      rule: "eslint/no-restricted-globals",
      reason:
        "Check byte offsets with a UTF-8 BOM, line separator and multibyte text.",
      operations: ["unicode: Bun"],
    },
  ],
  diagnostics,
);

for (const { filename, code, labels, message } of diagnostics) {
  const { line, column } = labels[0].span;

  if (!code) {
    process.stderr.write(`${filename}:${line}:${column} ${message}\n`);
    process.exitCode = 1;
    continue;
  }

  const rule = Text.replace(code, /^([^()]+)\(([^()]+)\)$/u, "$1/$2");

  if (
    Arr.some(
      hosts,
      (hit) =>
        hit.file === filename &&
        hit.rule === rule &&
        hit.lines[0] === line &&
        hit.column === column,
    )
  )
    continue;

  const key = `${code} ${line}`;
  const allowed = remaining.get(filename);
  const index = allowed?.indexOf(key) ?? -1;

  if (index >= 0) {
    allowed.splice(index, 1);
    continue;
  }

  process.stderr.write(`${filename}:${line}:${column} ${code} ${message}\n`);
  process.exitCode = 1;
}

for (const [file, entries] of remaining) {
  for (const entry of entries) {
    process.stderr.write(`${file}: Missing fixture diagnostic: ${entry}\n`);
    process.exitCode = 1;
  }
}
