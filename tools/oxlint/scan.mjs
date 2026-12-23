import {
  Array as Arr,
  Option,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
import { auditCoverage as coverage } from "./ratchet.ts";

const report = Schema.fromJsonString(
  Schema.Struct({
    number_of_files: Schema.Int,
    diagnostics: Schema.Array(
      Schema.Struct({
        filename: Schema.String,
        code: Schema.String,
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

/** @returns {never} */
export function fail(message) {
  process.stderr.write(message + "\n");
  process.exit(1);
}

// A normal finding exits 1 too. A malformed or incomplete report is never a clean area.
export function scan(files, rules = coverage) {
  if (files.length === 0) fail("No files to check.");

  const result = Bun.spawnSync(
    [
      "effect-tsgo",
      "oxlint",
      "--threads=1",
      "--disable-nested-config",
      "--no-ignore",
      "-c",
      "oxlint.candidates.ts",
      "--format=json",
      ...files,
    ],
    { stderr: "inherit", env: { ...Bun.env, ANTI_SLOP_MODE: "all" } },
  );

  const { diagnostics, number_of_files: checked } = readReport(result);

  if (checked !== files.length)
    fail(`Incomplete Oxlint run. Checked ${checked} of ${files.length} files.`);

  const findings = Arr.flatMap(
    diagnostics,
    ({ code, filename, labels, message }) => {
      const rule = Text.replace(code, /^([^()]+)\(([^()]+)\)$/u, "$1/$2");
      const { line, column } = labels[0].span;

      return Rec.has(rules, rule)
        ? [{ rule, filename, line, column, message }]
        : [];
    },
  );

  return { diagnostics, findings };
}

export function readReport(result) {
  const decoded = Schema.decodeUnknownOption(report)(result.stdout.toString());

  if (Option.isNone(decoded) || ![0, 1].includes(result.exitCode)) {
    process.stderr.write(result.stdout);
    fail("Invalid Oxlint report.");
  }

  const { diagnostics, number_of_files: checked } = decoded.value;

  if (!checked || (result.exitCode === 1 && diagnostics.length === 0))
    fail("Incomplete Oxlint report.");

  return decoded.value;
}
