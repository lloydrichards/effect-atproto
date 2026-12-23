import { String as Text } from "effect";
import { expect, it } from "vitest";
import { regressions } from "./integrity.mjs";

const before = `export default defineConfig({
  extends: [strict],
  options: { typeAware: true },
  jsPlugins: [{ name: "app", specifier: "./app.ts" }],
  rules: { "app/check": "error" },
})`;

it.each([
  ['"error"', '"warn"'],
  ['"app/check": "error"', ""],
  ["[strict]", "[]"],
  ["typeAware: true", "typeAware: false"],
  ['name: "app"', 'name: "renamed"'],
  ["extends:", 'ignorePatterns: ["apps/**"], extends:'],
  [
    "extends:",
    'overrides: [{ files: ["*.ts"], rules: { "app/check": "off" } }], extends:',
  ],
])("rejects weakening %s to %s", (from, to) => {
  expect(
    regressions("oxlint.config.ts", before, Text.replace(before, from, to)),
  ).not.toEqual([]);
});

it("allows an additional error and a removed permission", () => {
  const extra = Text.replace(before, "rules: {", 'rules: { extra: "error",');
  expect(regressions("oxlint.config.ts", before, extra)).toEqual([]);
  const site = 'const runtime = [{ file: "a", operations: ["one", "two"] }]';
  expect(
    regressions("runtime.ts", site, Text.replace(site, ', "two"', "")),
  ).toEqual([]);
  expect(
    regressions("runtime.ts", site, Text.replace(site, '"a"', '"b"')),
  ).toHaveLength(2);
});

it("checks ratchet coverage, the suppression baseline and inherited strictness", () => {
  const rules = 'const coverage = { "app/check": "all" } satisfies Coverage';
  expect(
    regressions("ratchet.ts", rules, Text.replace(rules, '"all"', "[]")),
  ).toHaveLength(1);
  expect(
    regressions("inline-directive-baseline.json", "{}", '{"a":["new"]}'),
  ).toHaveLength(1);
  expect(
    regressions(
      "tsconfig.json",
      "{}",
      '{"compilerOptions":{"strictNullChecks":false}}',
    ),
  ).toHaveLength(1);
  expect(
    regressions("tsconfig.json", '{"compilerOptions":{"strict":true}}', "{}"),
  ).toHaveLength(1);
});

it("allows reducing boundary permissions and rejects a new operation", () => {
  const entry =
    'const adapters = [{ files: ["a.ts"], rules: { "boundary/interop": ["error", { operations: ["read", "write"] }] } }]';

  const reduced = Text.replace(entry, ', "write"', "");

  expect(regressions("oxlint.policy.ts", entry, reduced)).toEqual([]);
  expect(regressions("oxlint.policy.ts", reduced, entry)).toHaveLength(1);
});

it("preserves required check commands when adding a new one", () => {
  const current = '{"scripts":{"lint":"check && audit"}}';
  const more = '{"scripts":{"lint":"check && audit && extra"}}';

  expect(regressions("package.json", current, more)).toEqual([]);
  expect(regressions("package.json", more, current)).toHaveLength(1);
});

it.each([
  ['["error", "definition", ["reject"]]', '"error"', '"off"'],
  ['["error", "definition", ["reject"]]', '"definition"', '"other"'],
  ['["error", { operations: ["read"] }]', '"error"', '"warn"'],
  ['["error", { strict: true, operations: ["read"] }]', "true", "false"],
])(
  "retains the settings of an adapter with permissions %s",
  (setting, from, to) => {
    const source = `const entry = { files: ["a.ts"], rules: { adapter: ${setting} } }`;
    expect(
      regressions("oxlint.policy.ts", source, Text.replace(source, from, to)),
    ).not.toEqual([]);
  },
);

it.each([
  ['{"include":["src/**/*","test/**/*"]}', '{"include":["src/**/*"]}'],
  ['{"files":["a.ts","b.ts"]}', '{"files":["a.ts"]}'],
  ["{}", '{"files":["a.ts"]}'],
  ['{"compilerOptions":{"skipLibCheck":false}}', "{}"],
])(
  "keeps compiler inputs and explicit inherited overrides %s",
  (previous, next) => {
    expect(regressions("apps/relay/tsconfig.json", previous, next)).not.toEqual(
      [],
    );
  },
);

it("checks each workspace type-check task and duplicate suppressions", () => {
  expect(
    regressions(
      "apps/relay/package.json",
      '{"scripts":{"type-check":"tsc"}}',
      '{"scripts":{"type-check":"true"}}',
    ),
  ).toHaveLength(1);
  expect(
    regressions(
      "inline-directive-baseline.json",
      '{"a":["entry"]}',
      '{"a":["entry","entry"]}',
    ),
  ).toHaveLength(1);
});
