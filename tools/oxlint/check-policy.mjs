import { Effect, Record as Rec, Schema, String as Text } from "effect";
import baseline from "./policy-baseline.json" with { type: "json" };

const fixtures = "tools/oxlint/fixtures";

const result = Bun.spawnSync(
  [
    "oxlint",
    "--disable-nested-config",
    "-c",
    "oxlint.policy.ts",
    "--format=json",
    "apps",
    "packages",
    fixtures,
  ],
  { stderr: "inherit" },
);

// The deliberately invalid fixtures must fail, even on a clean tree.
if (result.exitCode !== 1) {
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
            span: Schema.Struct({ line: Schema.Int, column: Schema.Int }),
          }),
        ),
      }),
    ),
  }),
);

const { diagnostics } = await Effect.runPromise(
  Schema.decodeUnknownEffect(report)(result.stdout.toString()),
);

const remaining = new Map(Rec.toEntries(baseline));
const lines = new Map();

for (const file of new Bun.Glob("*.ts").scanSync(fixtures)) {
  const path = `${fixtures}/${file}`;
  const expected = [];
  const source = await Bun.file(path).text();

  for (const [index, line] of source.split("\n").entries()) {
    const rules = line.split("// expect ")[1];

    if (!rules) continue;

    for (const rule of rules.split(" ")) expected.push(`${rule} ${index + 1}`);
  }

  remaining.set(path, expected);
}

for (const { filename, code = "parse", labels, message } of diagnostics) {
  const { line, column } = labels[0].span;

  if (!lines.has(filename))
    lines.set(filename, (await Bun.file(filename).text()).split("\n"));

  const source = Text.trim(lines.get(filename)[line - 1]);
  const key = `${code} ${Text.startsWith(filename, fixtures + "/") ? line : source}`;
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
    process.stderr.write(
      `${file}: Missing fixture diagnostic or obsolete policy baseline entry: ${entry}\n`,
    );
    process.exitCode = 1;
  }
}
