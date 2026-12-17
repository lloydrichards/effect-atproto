import { defineConfig } from "oxlint";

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

    // Keep control flow shallow and avoid patterns with surprising runtime behavior.
    "eslint/no-console": "error",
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

    // TypeScript checks returns, unused symbols, and switch fallthrough.
    "typescript/consistent-return": "off",
    "eslint/no-unused-vars": "off",
    "eslint/no-fallthrough": "off",

    // Leave these style and API choices to the workspace.
    "oxc/no-map-spread": "off",
    "eslint/object-shorthand": "off",
    "eslint/no-shadow": "off",
    "eslint/require-yield": "off",
    "eslint/no-await-in-loop": "off",
    "unicorn/no-new-array": "off",
    "unicorn/consistent-function-scoping": "off",
    "unicorn/no-array-sort": "off",
    "unicorn/no-array-reverse": "off",
    "unicorn/require-post-message-target-origin": "off",
    "unicorn/prefer-add-event-listener": "off",
    "unicorn/prefer-set-has": "off",
    "no-underscore-dangle": "off",
    "typescript/no-empty-interface": "off",
    "typescript/ban-ts-comment": "off",
    "typescript/no-namespace": "off",
    "typescript/no-dynamic-delete": "off",
    "typescript/no-invalid-void-type": "off",
    "typescript/no-unsafe-function-type": "off",
    "typescript/unified-signatures": "off",
    "typescript/no-empty-object-type": "off",
    "typescript/no-confusing-non-null-assertion": "off"
  },
  "overrides": [
    {
      // Tests own their runtime dependencies; production code must keep them explicit.
      "files": ["**/*.test.ts", "**/*.test.tsx"],
      "rules": {
        "effecttsgo/strict-effect-provide": "off"
      }
    },
    {
      // This build entry point runs before the library exists and only removes dist/.
      "files": ["packages/atproto/scripts/clean.mjs"],
      "rules": {
        "effecttsgo/node-builtin-import": "off"
      }
    }
  ],
  "plugins": ["typescript", "import", "oxc", "eslint", "unicorn", "node", "effecttsgo"],
  "categories": {
    "correctness": "error",
    "suspicious": "error",
    "perf": "error"
  }
});
