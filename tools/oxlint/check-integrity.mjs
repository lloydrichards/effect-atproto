import domain from "../../packages/domain/package.json" with { type: "json" };
import { publicApiIssues } from "./public-api.mjs";
import { Array as Arr, Record as Rec, String as Text } from "effect";
import ts from "typescript-ast";
import { regressions } from "./integrity.mjs";
import { serviceKeys, checkServiceKeys } from "./service-keys.mjs";
import { fail } from "./scan.mjs";

function git(...args) {
  const result = Bun.spawnSync(["git", ...args], { stderr: "inherit" });

  if (result.exitCode !== 0) fail("Cannot compare lint policy with Git.");

  return result.stdout.toString();
}

const base = Text.trim(
  git("merge-base", "--", Bun.env.ANTI_SLOP_BASE || "HEAD", "HEAD"),
);

const paths = [
  "oxlint.config.ts",
  "oxlint.policy.ts",
  "tools/oxlint.rules.ts",
  "tools/oxlint/anti-slop.ts",
  "tools/oxlint/permissions.ts",
  "tools/oxlint/runtime.ts",
  "tools/oxlint/ratchet.ts",
  "tools/oxlint/inline-directive-baseline.json",
  "package.json",
  ":(glob)apps/*/package.json",
  ":(glob)packages/*/package.json",
  ":(glob)**/tsconfig*.json",
  "packages/config-typescript/*.json",
];

const previous = new Set(
  Text.split(git("ls-tree", "-rz", "--name-only", base), "\0"),
);

const changed = git(
  "diff",
  "--no-renames",
  "--name-only",
  "-z",
  base,
  "--",
  ...paths,
);

const added = git(
  "ls-files",
  "--others",
  "--exclude-standard",
  "-z",
  "--",
  ...paths,
);

// Compare the same checks and permissions across the 0.3 package move.
const movedCore =
  previous.has("packages/atproto/package.json") &&
  !previous.has("packages/core/package.json") &&
  !ts.sys.fileExists("packages/atproto/package.json") &&
  ts.sys.fileExists("packages/core/package.json");

const originalPath = (path) =>
  movedCore
    ? Text.replace(path, /^packages\/core\//u, "packages/atproto/")
    : path;

const files = new Set(
  Arr.map(
    Arr.filter(Text.split(changed + added, "\0"), Text.isNonEmpty),
    (path) =>
      movedCore
        ? Text.replace(path, /^packages\/atproto\//u, "packages/core/")
        : path,
  ),
);

for (const file of files) {
  const path = originalPath(file);
  const source = previous.has(path) ? git("show", base + ":" + path) : "";

  const before = movedCore
    ? source
        .replaceAll("packages/atproto/", "packages/core/")
        .replaceAll("../atproto/src/", "../core/src/")
    : source;

  const after = ts.sys.readFile(file) ?? "";

  for (const issue of regressions(file, before, after)) {
    process.stderr.write(file + ": " + issue + "\n");
    process.exitCode = 1;
  }
}

// A new declaration can collide with a key in an unchanged file.
const sources = new Set(
  Text.split(git("ls-files", "-co", "--exclude-standard", "-z"), "\0"),
);

const current = Arr.flatMap([...sources], (path) =>
  /\.[cm]?[jt]sx?$/u.test(path)
    ? serviceKeys(path, ts.sys.readFile(path) ?? "")
    : [],
);

const original = Arr.flatMap(
  Arr.dedupe(Arr.map(current, (item) => item.path)),
  (path) =>
    previous.has(originalPath(path))
      ? serviceKeys(path, git("show", base + ":" + originalPath(path)))
      : [],
);

for (const issue of checkServiceKeys(current, original)) {
  process.stderr.write(issue + "\n");
  process.exitCode = 1;
}

// Read the SDK source directly so the check also runs before the first build.
const sdk = "packages/core/src/index.ts";

const entries = Arr.map(
  Rec.values(domain.exports),
  (path) => "packages/domain/" + Text.replace(path, /^\.\//u, ""),
);

const program = ts.createProgram([sdk, ...entries], {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ESNext,
  types: [],
  strict: true,
  paths: { "@effect-atproto/core": ["./" + sdk] },
});

for (const issue of publicApiIssues(program)) {
  process.stderr.write(issue + "\n");
  process.exitCode = 1;
}
