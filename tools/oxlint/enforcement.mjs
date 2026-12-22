import {
  Array as Arr,
  Result,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
import main from "../../oxlint.config.ts";
import policy, { adapters } from "../../oxlint.policy.ts";
import local, { checks, exceptions } from "../oxlint.rules.ts";
import antiSlop from "./anti-slop.ts";
import { areas, coverage } from "./ratchet.ts";
import { fail, readReport } from "./scan.mjs";
import inline from "./inline-directive-baseline.json" with { type: "json" };

function lint(config, targets) {
  return readReport(
    Bun.spawnSync(
      [
        "effect-tsgo",
        "oxlint",
        "--threads=1",
        "--disable-nested-config",
        "-c",
        config,
        "--format=json",
        ...targets,
      ],
      { stderr: "inherit" },
    ),
  );
}

// --print-config expands native categories and presets but omits JS plugin rules.
const printed = Bun.spawnSync(
  [
    "effect-tsgo",
    "oxlint",
    "-c",
    "oxlint.config.ts",
    "--print-config",
    "packages/atproto/src/Xrpc.ts",
  ],
  { stderr: "inherit" },
);

if (printed.exitCode !== 0)
  fail("Unable to resolve the main Oxlint configuration.");

const config = Schema.fromJsonString(
  Schema.Struct({
    rules: Schema.Record(Schema.String, Schema.Literals(["deny", "warn"])),
  }),
);

const parsed = Schema.decodeResult(config)(printed.stdout.toString());

if (Result.isFailure(parsed)) fail(parsed.failure.message);

const { rules: native } = parsed.success;

function capabilities(rule, setting) {
  if (rule === "boundary/interop") return setting[1];

  if (rule === "eslint/no-restricted-globals")
    return Arr.difference(policy.rules[rule][1].globals, setting[1].globals);

  return [rule];
}

function findingKey({ filename, code, message }) {
  const rule = code.replace(/^([^()]+)\(([^()]+)\)$/u, "$1/$2");

  // The boundary plugins report individual methods and globals under one rule each.
  const name =
    /^Unexpected use of '([^']+)'/u.exec(message)?.[1] ??
    /^Keep Effect\.(\w+) at/u.exec(message)?.[1] ??
    (Text.startsWith(message, "Run the Effect at") ? "run" : rule);

  return `${filename} ${rule} ${name}`;
}

function evidence(entries, report) {
  const findings = Arr.groupBy(report.diagnostics, findingKey);

  function verify(file, rule, name, reason) {
    const key = `${file} ${rule} ${name}`;

    if (!Rec.has(findings, key)) fail(`Unused Oxlint exception: ${key}`);

    const lines = Arr.map(findings[key], (hit) => hit.labels[0].span.line);

    return { file, rule, name, reason, lines };
  }

  return Arr.flatMap(entries, ({ files, rules, reason }) => {
    if (!reason?.trim()) fail("Missing Oxlint exception reason.");

    return Arr.flatMap(files, (file) => {
      // Deliberate failures and allowed counterexamples have their own fixture check.
      if (Text.startsWith(file, "tools/oxlint/fixtures/")) return [];

      return Arr.flatMap(Rec.toEntries(rules), ([rule, setting]) =>
        Arr.map(capabilities(rule, setting), (name) =>
          verify(file, rule, name, reason),
        ),
      );
    });
  });
}

const workspace = lint("oxlint.audit.ts", ["."]);
const boundaries = lint("oxlint.policy-audit.ts", ["apps", "packages"]);
const exemptions = evidence(exceptions, workspace);
const permissions = evidence(adapters, boundaries);
const path = ".cache/reports/oxlint-enforcement.json";

const encode = Schema.encodeResult(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

const contents = encode({
  main: {
    files: workspace.number_of_files,
    options: local.options,
    ignores: main.ignorePatterns,
    native,
    configured: local.rules,
    plugins: antiSlop.rules,
    areas,
    subscriptionRetry: {
      file: "infra/Subscription.ts",
      operation: "followSubscription",
      reason:
        "Relay and AppView repeat transient failures in batches of 240 until scoped shutdown, clean stream completion or a terminal failure.",
    },
    coverage,
    checks,
    exemptions,
    inline,
  },
  boundary: {
    files: boundaries.number_of_files,
    targets: ["apps", "packages"],
    ignores: policy.ignorePatterns,
    rules: policy.rules,
    adapters,
    permissions,
  },
});

if (Result.isFailure(contents)) fail(contents.failure.message);

await Bun.write(path, contents.success + "\n");

process.stdout.write(
  `${Rec.keys(native).length} native rules, ${exemptions.length} file exceptions and ${permissions.length} adapter permissions verified. See ${path}\n`,
);
