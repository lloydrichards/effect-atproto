import { adapters } from "../oxlint.policy.ts";
import { Array as Arr, String as Text } from "effect";
import { defineConfig, type OxlintOverride } from "oxlint";

// Each file and rule pair must produce a diagnostic when checked without exceptions.
export const exceptions = [
  // Reuse only the exact entry points already checked by boundary/interop.
  ...Arr.flatMap(adapters, ({ files, rules, reason }) => {
    const bridge = rules["boundary/interop"];

    if (!bridge?.[1].includes("run")) return [];

    return [
      {
        reason,
        files: Arr.filter(
          files,
          (file) => !Text.startsWith(file, "tools/oxlint/fixtures/"),
        ),
        rules: { "enfect/effect-run-in-body": "off" as const },
      },
    ];
  }),
  {
    reason:
      "These standalone CLI commands start their own runtime to perform file, fixture or server work.",
    files: [
      "tools/oxlint/audit.mjs",
      "tools/oxlint/check-directives.mjs",
      "tools/oxlint/check-policy.mjs",
      "tools/oxlint/check-ratchet.mjs",
      "tools/oxlint/enforcement.mjs",
      "tools/demo/setup.mjs",
      "infra/Presenter.ts",
      "test/interop/fixtures.mjs",
    ],
    rules: { "enfect/effect-run-in-body": "off" },
  },
  {
    reason:
      "The isolated Node probes start an Effect from the official SDK and Node HTTP adapter entry points.",
    files: [
      "test/reference-pds/reference-pds.ts",
      "test/reference-pds/lex-probe.mjs",
      "test/reference-pds/sync-probe.ts",
    ],
    rules: { "enfect/effect-run-in-body": "off" },
  },
  {
    reason:
      "A single Playwright page must finish each viewport change and replay step in order.",
    files: ["apps/client/test/TwoPds.test.ts"],
    rules: { "eslint/no-await-in-loop": "off" },
  },
  {
    reason:
      "Poll one server until ready, then issue the ordered reference-client probes.",
    files: ["test/reference-pds/lex-probe.mjs"],
    rules: { "eslint/no-await-in-loop": "off" },
  },
  {
    reason:
      "Oxlint flags Deferred.make<void>(), Effect.callback<void>() and XRPC's no-content handlers even with allowInGenericTypeArguments enabled.",
    files: [
      "apps/appview/test/AppView.test.ts",
      "apps/client/test/TimelineObservation.test.ts",
      "apps/pds/src/pds/LocalOAuth.ts",
      "apps/relay/test/Identity.test.ts",
      "apps/relay/test/Recovery.test.ts",
      "apps/relay/test/Relay.test.ts",
      "packages/atproto/src/XrpcServer.ts",
      "packages/atproto/src/XrpcTypes.ts",
      "packages/atproto/test/RequireAccount.test.ts",
      "packages/atproto/test/XrpcClient.test.ts",
      "packages/atproto/test/XrpcStreaming.test.ts",
      "packages/atproto/test/XrpcSubscription.test.ts",
      "packages/atproto/test/integration/HttpStreaming.test.ts",
    ],
    rules: { "typescript/no-invalid-void-type": "off" },
  },
  {
    reason:
      "Each switch returns for every variant. TypeScript checks exhaustiveness and noImplicitReturns, while Oxlint assumes a path past the switch.",
    files: [
      "packages/atproto/scripts/lexicon/Generate.ts",
      "packages/atproto/src/internal/queryParams.ts",
      "packages/atproto/src/internal/signedRepo.ts",
    ],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "These Effect generators return yield* for failures and may complete successfully without a value. TypeScript checks noImplicitReturns.",
    files: [
      "apps/appview/src/AppView.ts",
      "apps/appview/src/Store.ts",
      "apps/appview/test/AppView.test.ts",
      "apps/client/src/Timeline.ts",
      "apps/client/test/support/stack.ts",
      "apps/pds/src/pds/Repository.ts",
      "apps/pds/test/Pds.test.ts",
      "apps/relay/src/Relay.ts",
      "apps/relay/src/Store.ts",
      "apps/relay/src/Verify.ts",
      "apps/relay/test/Relay.test.ts",
      "packages/atproto/scripts/lexicon.mjs",
      "packages/atproto/src/XrpcServer.ts",
      "packages/atproto/test/Repo.test.ts",
      "packages/atproto/test/SignedRepo.test.ts",
      "packages/atproto/test/Sync.test.ts",
      "packages/atproto/test/XrpcClient.test.ts",
      "packages/atproto/test/XrpcServer.test.ts",
      "test/reference-pds/sync-probe.ts",
    ],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "The optional peer is loaded by computed import for browser builds. Its LexMap type omits signed 64-bit bigint values that prepareMap range-checks for the writer.",
    files: ["packages/atproto/src/internal/signedRepo.ts"],
    rules: {
      "typescript/no-unsafe-type-assertion": "off",
    },
  },
  {
    reason:
      "The stock PDS starts on Node HTTP sockets and owns native callbacks.",
    files: ["test/reference-pds/reference-pds.ts"],
    rules: {
      "effecttsgo/node-builtin-import": "off",
      "effecttsgo/async-function": "off",
      "effecttsgo/global-fetch": "off",
    },
  },
  {
    reason:
      "The sync probe uses pinned HTTP and WebSocket adapters and launches a separate Node process to isolate the packed client from the PDS. Node loads the compiled SDK by URL before the dist entry can be resolved by TS.",
    files: ["test/reference-pds/sync-probe.ts"],
    rules: {
      "typescript/no-unsafe-assignment": "off",
      "effecttsgo/node-builtin-import": "off",
    },
  },
  {
    reason:
      "The reverse probe launches Bun and verifies the raw CAR with the official SDK, independently of our client.",
    files: ["test/reference-pds/lex-probe.mjs"],
    rules: {
      "effecttsgo/global-fetch": "off",
      "effecttsgo/node-builtin-import": "off",
    },
  },
  {
    reason:
      "Bun's static gateway forwards a native Response stream with a fixed destination.",
    files: ["tools/demo/viewer.mjs"],
    rules: {
      "effecttsgo/async-function": "off",
      "effecttsgo/global-fetch": "off",
    },
  },
  {
    reason:
      "Exclusive creation protects the local signing keys from accidental replacement.",
    files: ["tools/demo/setup.mjs"],
    rules: {
      "effecttsgo/node-builtin-import": "off",
    },
  },
  {
    reason:
      "The official issuer consumes a Node HTTP listener and a native Fetch adapter.",
    files: ["apps/pds/src/pds/LocalOAuth.ts"],
    rules: {
      "effecttsgo/global-fetch": "off",
      "effecttsgo/node-builtin-import": "off",
    },
  },
  {
    reason:
      "The local launcher creates its secret file exclusively and relays CLI process signals.",
    files: ["infra/Dev.ts"],
    rules: {
      "effecttsgo/async-function": "off",
      "effecttsgo/node-builtin-import": "off",
    },
  },
  {
    reason:
      "Vite's preview bridge preserves native HTTP navigation headers and streams.",
    files: ["apps/client/previewGateway.ts"],
    rules: {
      "effecttsgo/node-builtin-import": "off",
    },
  },
  {
    reason: "Playwright's route callbacks and browser actions use promises.",
    files: ["apps/client/test/TwoPds.test.ts"],
    rules: {
      "effecttsgo/async-function": "off",
    },
  },
  {
    reason:
      "The browser test fixture starts subprocesses and probes their real HTTP endpoints.",
    files: ["apps/client/test/support/stack.ts"],
    rules: {
      "effecttsgo/global-fetch": "off",
      "effecttsgo/node-builtin-import": "off",
    },
  },
  {
    reason:
      "These tests install scoped HTTP, storage, logging or socket layers at the test boundary.",
    files: [
      "apps/appview/test/AppView.test.ts",
      "apps/client/test/TimelineObservation.test.ts",
      "apps/pds/test/Pds.test.ts",
      "apps/relay/test/Identity.test.ts",
      "apps/relay/test/Recovery.test.ts",
      "apps/relay/test/Relay.test.ts",
      "apps/relay/test/Store.test.ts",
      "packages/atproto/test/Collection.test.ts",
      "packages/atproto/test/Identity.test.ts",
      "packages/atproto/test/Repo.test.ts",
      "packages/atproto/test/SignedRepo.test.ts",
      "packages/atproto/test/Sync.test.ts",
      "packages/atproto/test/Xrpc.test.ts",
      "packages/atproto/test/XrpcClient.test.ts",
      "packages/atproto/test/XrpcServer.test.ts",
      "packages/atproto/test/XrpcStreaming.test.ts",
      "packages/atproto/test/XrpcSubscription.test.ts",
    ],
    rules: {
      "effecttsgo/strict-effect-provide": "off",
    },
  },
  {
    reason:
      "This build entry point runs before the library exists and only removes dist/.",
    files: ["packages/atproto/scripts/clean.mjs"],
    rules: {
      "effecttsgo/node-builtin-import": "off",
    },
  },
] satisfies Array<OxlintOverride & { reason: string }>;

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
    ...Arr.map(exceptions, ({ files, rules }) => ({ files, rules })),
  ],
  "plugins": ["typescript", "import", "oxc", "eslint", "unicorn", "node", "effecttsgo"],
  "categories": {
    "correctness": "error",
    "suspicious": "error",
    "perf": "error"
  }
});
