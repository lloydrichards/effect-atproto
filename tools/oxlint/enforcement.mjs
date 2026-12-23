import {
  Array as Arr,
  Filter,
  Result,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
import main from "../../oxlint.config.ts";
import policy, { adapters, boundaryTargets } from "../../oxlint.policy.ts";
import local, { checks } from "../oxlint.rules.ts";
import antiSlop from "./anti-slop.ts";
import { verifyNative } from "./native.ts";
import { nativeSites, hostSites } from "./permissions.ts";
import { areas, coverage } from "./ratchet.ts";
import { providers, runtime } from "./runtime.ts";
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

// Oxlint includes JS plugin rules and preserves options in --print-config.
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

const severity = Schema.Literals(["deny", "warn"]);

const config = Schema.fromJsonString(
  Schema.Struct({
    rules: Schema.Record(
      Schema.String,
      Schema.Union([
        severity,
        Schema.TupleWithRest(Schema.Tuple([severity]), [Schema.Unknown]),
      ]),
    ),
  }),
);

const parsed = Schema.decodeResult(config)(printed.stdout.toString());

if (Result.isFailure(parsed)) fail(parsed.failure.message);

const plugins = new Set(Arr.map(main.jsPlugins, (plugin) => plugin.name));

const native = Rec.filter(
  parsed.success.rules,
  (_, key) => !plugins.has(Text.split(key, "/")[0]),
);

function findingKey({ filename, code, message }) {
  const rule = code.replace(/^([^()]+)\(([^()]+)\)$/u, "$1/$2");
  const name = /Unapproved operation: (.+)$/su.exec(message)?.[1];

  return `${filename} ${rule} ${name ?? rule}`;
}

function evidence(entries, report) {
  const findings = Arr.groupBy(report.diagnostics, findingKey);

  function verify(file, rule, name, reason) {
    const key = `${file} ${rule} ${name}`;

    if (!Rec.has(findings, key)) fail(`Unused Oxlint exception: ${key}`);

    const lines = Arr.map(findings[key], (hit) => hit.labels[0].span.line);

    const { column } = findings[key][0].labels[0].span;

    return { file, rule, name, reason, lines, column };
  }

  /**
   * @param {typeof runtime} sites
   * @param {string} rule
   */
  function matchOperations(sites, rule) {
    return Arr.flatMap(sites, ({ file, reason, operations }) => {
      if (
        !Text.trim(reason) ||
        operations.length === 0 ||
        new Set(operations).size !== operations.length
      )
        fail(`Invalid operation permissions for ${file}`);

      return Arr.map(operations, (operation) => {
        const hit = verify(file, rule, operation, reason);

        if (hit.lines.length !== 1)
          fail(`Repeated operation in ${file}: ${operation}`);

        return hit;
      });
    });
  }

  const permissions = Arr.flatMap(entries, ({ files, rules, reason }) => {
    if (!reason?.trim()) fail("Missing Oxlint exception reason.");

    return Arr.flatMap(files, (file) => {
      // Deliberate failures and allowed counterexamples have their own fixture check.
      if (Text.startsWith(file, "tools/oxlint/fixtures/")) return [];

      return Arr.flatMap(Rec.toEntries(rules), ([rule, setting]) => {
        const operations =
          rule === "boundary/interop" ? setting[1].operations : setting[2];

        return matchOperations([{ file, reason, operations }], rule);
      });
    });
  });

  return { permissions, matchOperations };
}

const workspace = lint("oxlint.audit.ts", ["."]);
const boundaries = lint("oxlint.policy-audit.ts", boundaryTargets);
const primary = evidence([], workspace);
const boundary = evidence(adapters, boundaries);
const nativeOperations = verifyNative(nativeSites, workspace.diagnostics);
const hosts = verifyNative(hostSites, boundaries.diagnostics);

const operations = primary.matchOperations(
  runtime,
  "enfect/effect-run-in-body",
);

const fixtures = boundary.matchOperations(
  providers,
  "boundary/fixture-provider",
);

const [runners, permissions] = Arr.partition(
  boundary.permissions,
  Filter.fromPredicate(
    (hit) =>
      hit.rule === "boundary/interop" && Text.startsWith(hit.name, "run"),
  ),
);

const exemptions = Arr.map(nativeSites, (site) => ({
  ...site,
  name: site.rule,
  lines: Arr.flatMap(nativeOperations, (hit) =>
    hit.file === site.file && hit.rule === site.rule ? hit.lines : [],
  ),
}));

// Every diagnostic from the unmasked pass must have one explanation.
function verifyCoverage(report, entries) {
  const remaining = new Set(
    Arr.map(
      entries,
      ({ file, rule, lines, column }) =>
        `${file}:${lines[0]}:${column} ${rule}`,
    ),
  );

  for (const diagnostic of report.diagnostics) {
    const { line, column } = diagnostic.labels[0].span;
    const rule = diagnostic.code.replace(/^([^()]+)\(([^()]+)\)$/u, "$1/$2");
    const key = `${diagnostic.filename}:${line}:${column} ${rule}`;

    if (!remaining.delete(key)) fail(`${key} ${diagnostic.message}`);
  }

  if (remaining.size || report.diagnostics.length !== entries.length)
    fail("Incomplete or duplicate Oxlint permission evidence.");
}

verifyCoverage(workspace, [...nativeOperations, ...operations]);

verifyCoverage(boundaries, [...runners, ...permissions, ...hosts, ...fixtures]);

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
    nativeOperations,
    operations,
    inline,
  },
  boundary: {
    files: boundaries.number_of_files,
    targets: boundaryTargets,
    ignores: policy.ignorePatterns,
    rules: policy.rules,
    adapters,
    permissions: [...permissions, ...hosts],
    operations: runners,
    providers: fixtures,
  },
});

if (Result.isFailure(contents)) fail(contents.failure.message);

await Bun.write(path, contents.success + "\n");

process.stdout.write(
  `${Rec.keys(native).length} native rules, ${exemptions.length} scoped exceptions (${nativeOperations.length} operations), ${operations.length} runner calls, ${fixtures.length} fixture providers, ${hosts.length} host operations and ${permissions.length} bridge or throw operations verified. See ${path}\n`,
);
