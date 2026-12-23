import { Array as Arr, String as Text } from "effect";
import ts from "typescript-ast";
import { regressions } from "./integrity.mjs";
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

const files = new Set(
  Arr.filter(Text.split(changed + added, "\0"), Text.isNonEmpty),
);

for (const file of files) {
  const before = previous.has(file) ? git("show", base + ":" + file) : "";
  const after = ts.sys.readFile(file) ?? "";

  for (const issue of regressions(file, before, after)) {
    process.stderr.write(file + ": " + issue + "\n");
    process.exitCode = 1;
  }
}
