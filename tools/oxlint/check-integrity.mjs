import domain from "../../packages/domain/package.json" with { type: "json" };
import { publicApiIssues } from "./public-api.mjs";
import { Array as Arr, Record as Rec, String as Text } from "effect";
import ts from "typescript-ast";
import { regressions } from "./integrity.mjs";
import {
  serviceKeys,
  checkServiceKeys,
  serviceParameters,
} from "./service-keys.mjs";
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

const deleted = Text.split(
  git("diff", "--name-only", "--diff-filter=D", "-z", base, "--"),
  "\0",
);

for (const file of files) {
  const before = previous.has(file) ? git("show", base + ":" + file) : "";
  const after = ts.sys.readFile(file) ?? "";

  for (const issue of regressions(file, before, after, deleted)) {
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
    previous.has(path) ? serviceKeys(path, git("show", base + ":" + path)) : [],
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

const oauth = "packages/oauth/src/index.ts";
const browserOAuth = "packages/oauth/src/BrowserOAuth.ts";
const nodeOAuth = "packages/oauth/src/NodeOAuth.ts";

const api = [
  sdk,
  "packages/bsky/src/index.ts",
  oauth,
  browserOAuth,
  nodeOAuth,
  ...entries,
];

const operations = Arr.filter(
  [...sources],
  (path) =>
    /^(?:(?:apps|packages)\/[^/]+\/src|examples\/[^/]+)\/.+\.[cm]?tsx?$/u.test(
      path,
    ) &&
    !/(?:\/(?:tests?|__tests__)\/|\.(?:test|spec|d)\.[cm]?tsx?$)/u.test(path),
);

const program = ts.createProgram([...new Set([...api, ...operations])], {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ESNext,
  types: [],
  strict: true,
  paths: {
    "effect-atproto": ["./" + sdk],
    "effect-atproto/bsky": ["./packages/bsky/src/index.ts"],
    "effect-atproto/oauth": ["./" + oauth],
    "effect-atproto/oauth/browser": ["./" + browserOAuth],
    "effect-atproto/oauth/node": ["./" + nodeOAuth],
    "@effect-atproto/oauth": ["./" + oauth],
    "effect-atproto/*": ["./packages/core/src/*.ts"],
    "#core": ["./" + sdk],
    "@effect-atproto/core": ["./" + sdk],
    "@effect-atproto/bsky": ["./packages/bsky/src/index.ts"],
  },
});

for (const issue of [
  ...publicApiIssues(program, api),
  ...serviceParameters(program, operations),
]) {
  process.stderr.write(issue + "\n");
  process.exitCode = 1;
}
