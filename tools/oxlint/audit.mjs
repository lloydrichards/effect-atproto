import {
  Array as Arr,
  Effect,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
import config from "../../oxlint.config.ts";
import { areas, auditCoverage as coverage } from "./ratchet.ts";
import { fail, scan } from "./scan.mjs";

const args = Bun.argv.slice(2);
const ids = Rec.keys(coverage);
const owners = Rec.keys(areas);

function selection(flag, values) {
  const index = args.indexOf(flag);

  if (index < 0) return values;

  const value = args[index + 1];

  if (!values.includes(value))
    fail(`Expected ${flag} to be one of ${values.join(", ")}.`);

  return [value];
}

const rules = selection("--rule", ids);
const selected = selection("--area", owners);

const ignored = Arr.map(
  config.ignorePatterns,
  (pattern) => new Bun.Glob(pattern),
);

const listed = Bun.spawnSync(
  ["git", "ls-files", "-co", "--exclude-standard", "-z"],
  {
    stderr: "inherit",
  },
);

if (listed.exitCode !== 0) fail("Unable to enumerate source files.");

const paths = new Set(Text.split(listed.stdout.toString(), "\0"));

const sources = Arr.filter(
  [...paths],
  (path) =>
    /\.[cm]?[jt]sx?$/u.test(path) &&
    !Arr.some(ignored, (glob) => glob.match(path)),
);

const findSources = Effect.filter(sources, (path) =>
  Effect.tryPromise({
    try: () => Bun.file(path).exists(),
    catch: (cause) => ({ path, cause }),
  }),
);

const existing = await Effect.runPromise(findSources);

function owner(path) {
  const matches = Arr.filter(owners, (area) =>
    Arr.some(areas[area], (glob) => new Bun.Glob(glob).match(path)),
  );

  if (matches.length !== 1)
    fail(
      `Expected one ratchet area for ${path}, found ${Arr.join(matches, ", ")}.`,
    );

  return matches[0];
}

const targets = Arr.filter(existing, (path) => selected.includes(owner(path)));

const counts = Rec.fromEntries(
  Arr.map(rules, (rule) => [
    rule,
    Rec.fromEntries(Arr.map(selected, (area) => [area, 0])),
  ]),
);

const findings = Arr.filter(scan(targets).findings, (row) =>
  rules.includes(row.rule),
);

for (const row of findings) {
  const area = owner(row.filename);

  counts[row.rule][area]++;
}

if (args.includes("--json")) {
  const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

  const json = {
    files: targets.length,
    total: findings.length,
    counts,
    findings,
  };

  process.stdout.write((await Effect.runPromise(encode(json))) + "\n");
} else {
  process.stdout.write(
    `${targets.length} files, ${rules.length} rules, ${findings.length} findings\n`,
  );

  for (const rule of rules) {
    const affected = Arr.filter(selected, (area) => counts[rule][area] > 0);

    const summary = Arr.map(
      affected,
      (area) => area + "=" + counts[rule][area],
    );

    process.stdout.write(rule + "  " + (Arr.join(summary, " ") || "0") + "\n");
  }

  if (args.includes("--list")) {
    for (const row of findings) {
      process.stdout.write(
        `${row.filename}:${row.line}:${row.column} ${row.rule} ${row.message}\n`,
      );
    }
  }
}
