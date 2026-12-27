import { nativeSites } from "./oxlint/permissions.ts";
import { runtime } from "./oxlint/runtime.ts";
import { Array as Arr } from "effect";
import { defineConfig, type OxlintOverride } from "oxlint";

// The strict pass in lint:enforcement rechecks these rules without overrides.
export const exceptions = Arr.map(nativeSites, ({ file, rule, reason }) => ({
  files: [file],
  rules: { [rule]: "off" as const },
  reason,
}));

export const checks = [
  {
    files: ["{apps,packages}/*/src/**/*.{ts,tsx,mts,cts}"],
    rules: {
      "effect/no-unused-internal": "error",
    },
  },
  {
    // Cross-file declarations in internal modules are outside the public API.
    files: ["{apps,packages}/*/src/**/internal/**/*.{ts,tsx,mts,cts}"],
    rules: {
      "workspace/require-internal-jsdoc": "error",
    },
  },
  {
    files: ["**/*.{ts,tsx,cts}", "{apps,packages}/*/src/**/*.mts"],
    rules: {
      "typescript/no-unsafe-argument": "error",
      "typescript/no-unsafe-assignment": "error",
      "typescript/no-unsafe-call": "error",
      "typescript/no-unsafe-member-access": "error",
      "typescript/no-unsafe-return": "error",
    },
  },
  {
    files: ["examples/**/*.{ts,tsx,mts,cts}"],
    rules: { "effect/no-unused-internal": "error" },
  },
  {
    files: ["examples/**/*.mts"],
    rules: {
      "typescript/no-unsafe-argument": "error",
      "typescript/no-unsafe-assignment": "error",
      "typescript/no-unsafe-call": "error",
      "typescript/no-unsafe-member-access": "error",
      "typescript/no-unsafe-return": "error",
    },
  },
  {
    files: ["examples/**/internal/**/*.{ts,tsx,mts,cts}"],
    rules: { "workspace/require-internal-jsdoc": "error" },
  },
] satisfies Array<OxlintOverride>;

// prettier-ignore
export default defineConfig({
  "options": {
    "typeAware": true,
    "denyWarnings": true,
    "reportUnusedDisableDirectives": "error"
  },
  "rules": {
    // Imports distinguish type-only references from runtime side effects.
    "typescript/consistent-type-imports": [
      "error",
      {
        "fixStyle": "inline-type-imports"
      }
    ],
    "typescript/no-import-type-side-effects": "error",
    "import/no-duplicates": "error",
    "import/no-self-import": "error",
    "import/no-empty-named-blocks": "error",
    "import/no-unassigned-import": [
      "error",
      {
        "allow": ["**/*.css"]
      }
    ],

    // Preserve type information and remove casts and branches the compiler proves redundant.
    "typescript/no-unnecessary-condition": [
      "error",
      { "allowConstantLoopConditions": "only-allowed-literals" }
    ],
    "typescript/no-unnecessary-type-assertion": "error",
    "typescript/no-unnecessary-type-constraint": "error",
    "typescript/no-useless-empty-export": "error",
    "typescript/no-explicit-any": "error",
    "typescript/no-non-null-assertion": "error",
    "typescript/switch-exhaustiveness-check": [
      "error",
      {
        "allowDefaultCaseForExhaustiveSwitch": true,
        "considerDefaultExhaustiveForUnions": true
      }
    ],
    "typescript/no-misused-promises": "error",
    "typescript/use-unknown-in-catch-callback-variable": "error",
    "typescript/return-await": ["error", "error-handling-correctness-only"],

    // Keep control flow shallow and avoid patterns with surprising runtime behavior.
    "eslint/no-console": "error",
    "eslint/eqeqeq": "error",
    "eslint/prefer-const": "error",
    "eslint/no-self-compare": "error",
    "eslint/no-useless-assignment": "error",
    "eslint/array-callback-return": "error",
    "eslint/no-empty": "error",
    "eslint/no-promise-executor-return": "error",
    "eslint/no-warning-comments": ["error", { "terms": ["@nocommit"] }],
    "eslint/no-var": "error",
    "eslint/no-useless-constructor": "error",
    "unicorn/no-abusive-eslint-disable": "error",
    "eslint/no-unneeded-ternary": "error",
    "eslint/no-useless-concat": "error",
    "oxc/misrefactored-assign-op": "error",
    "unicorn/prefer-array-flat-map": "error",
    "unicorn/no-accessor-recursion": "error",
    "max-depth": ["error", 3],
    "max-nested-callbacks": ["error", 4],
    "no-nested-ternary": "error",

    // Use consistent array types and reserve underscore-prefixed names for intentional omissions.
    "typescript/array-type": [
      "error",
      {
        "default": "generic",
        "readonly": "generic"
      }
    ],
    "typescript/no-unused-vars": [
      "error",
      {
        "argsIgnorePattern": "^_",
        "varsIgnorePattern": "^_"
      }
    ],

    "eslint/no-underscore-dangle": ["error", { "allow": ["_tag"] }],
    "eslint/no-fallthrough": "error",
    "eslint/object-shorthand": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/no-namespace": "error",
    "typescript/no-dynamic-delete": "error",
    "typescript/no-unsafe-function-type": "error",
    "typescript/unified-signatures": "error",
    "typescript/no-invalid-void-type": "error",
    // Preserve the named SDK extension point. This rule also checks empty interfaces.
    "typescript/no-empty-object-type": ["error", { "allowWithName": "^RecoveredSnapshot$" }]
  },
  "overrides": [
    ...checks,
    ...Arr.map(runtime, ({ file, operations }): OxlintOverride => ({
      files: [file],
      rules: { "enfect/effect-run-in-body": ["error", { operations }] },
    })),
    ...Arr.map(exceptions, ({ files, rules }) => ({ files, rules })),
  ],
  "plugins": ["typescript", "import", "oxc", "eslint", "unicorn", "node", "effecttsgo"],
  "categories": {
    "correctness": "error",
    "suspicious": "error",
    "perf": "error"
  }
});
