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
      "Each Bun lint command waits for its own file scan or fixture I/O before checking diagnostics and setting the process exit status.",
    files: [
      "tools/oxlint/audit.mjs",
      "tools/oxlint/check-directives.mjs",
      "tools/oxlint/check-policy.mjs",
      "tools/oxlint/check-ratchet.mjs",
    ],
    rules: { "enfect/effect-run-in-body": "off" },
  },
  {
    reason:
      "The container entry point awaits schema encoding of the two Relay sources and generation of credentials before publishing any files.",
    files: ["tools/demo/setup.mjs"],
    rules: { "enfect/effect-run-in-body": "off" },
  },
  {
    reason:
      "Only the command branch starts the fixture suite. Imports expose effects so tests can run the same checks.",
    files: ["test/interop/fixtures.mjs"],
    rules: { "enfect/effect-run-in-body": "off" },
  },
  {
    reason:
      "The official Node client owns the test loop. Its launcher reads PATH for the child and obtains a timestamp from the Effect clock.",
    files: ["test/reference-pds/lex-probe.mjs"],
    rules: { "enfect/effect-run-in-body": "off" },
  },
  {
    reason:
      "The standalone Node probe awaits its scoped SDK program so the reference server shuts down before the process exits.",
    files: ["test/reference-pds/sync-probe.ts"],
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
      "The public XRPC contract permits void for a procedure with no output, including a union with a decoded body. The client type tests lock that distinction.",
    files: [
      "packages/atproto/src/XrpcServer.ts",
      "packages/atproto/src/XrpcTypes.ts",
      "packages/atproto/test/XrpcClient.test.ts",
    ],
    rules: { "typescript/no-invalid-void-type": "off" },
  },
  {
    reason:
      "The generator skips absent HTTP bodies and stores validated documents without a result. Invalid shapes and duplicate IDs must exit with return yield*.",
    files: ["packages/atproto/scripts/lexicon/Generate.ts"],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "The scalar decoder covers every kind. The field loop skips absent keys but must return yield* for malformed values.",
    files: ["packages/atproto/src/internal/queryParams.ts"],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "The write switch covers every peer action. Recovery skips deletes with no CID but must return yield* on a missing record block.",
    files: ["packages/atproto/src/internal/signedRepo.ts"],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "The follower skips replayed boundaries and info frames, but must return yield* when the stream diverges from the saved checkpoint.",
    files: ["apps/appview/src/AppView.ts"],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "Account status updates finish without projecting records. A stale checkpoint must return yield* to roll back the transaction.",
    files: ["apps/appview/src/Store.ts"],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "The worker ignores duplicate and former-host events. Rejected events and suspension for a restart require return yield* to terminate the generator path.",
    files: ["apps/relay/src/Relay.ts"],
    rules: { "typescript/consistent-return": "off" },
  },
  {
    reason:
      "No-op refreshes and superseded updates return without a value. Failed checkpoint and ownership checks must return yield* to abort the transaction.",
    files: ["apps/relay/src/Store.ts"],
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
      "The reference PDS requires a Node listener, temporary storage and random credentials. Its async callbacks publish PLC operations and use native fetch to create the fixture accounts.",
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
      "The issuer middleware requires a Node HTTP listener and a Fetch implementation including preconnect. Both paths enforce the same origin allowlist.",
    files: ["apps/pds/src/pds/LocalOAuth.ts"],
    rules: {
      "effecttsgo/global-fetch": "off",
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
      "The HTTPS proxy forwards a native request body with manual redirects. Readiness checks use the same Fetch API with abort signals.",
    files: ["apps/client/test/support/stack.ts"],
    rules: {
      "effecttsgo/global-fetch": "off",
    },
  },
  {
    reason:
      "Replay tests reopen stores against the same files, capture one failure with a scoped logger and substitute sockets for each connection.",
    files: ["apps/appview/test/AppView.test.ts"],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "The exporter must close and flush its batch before the collector is inspected and shut down.",
    files: ["apps/client/test/TimelineObservation.test.ts"],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "Each corruption test must open a private database or reopen the same on-disk database after tampering.",
    files: ["apps/pds/test/Pds.test.ts"],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "The Relay tests bind databases to the providers created inside each scenario and capture rejection logs only for the affected subscription.",
    files: [
      "apps/relay/test/Identity.test.ts",
      "apps/relay/test/Recovery.test.ts",
      "apps/relay/test/Relay.test.ts",
    ],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "The timeout must cover both acquisition and use of the test database, including reopening the store.",
    files: ["apps/relay/test/Store.test.ts"],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "Each resolution scenario builds its own resolver with the scripted HTTP responses and DNS settings for that case.",
    files: ["packages/atproto/test/Identity.test.ts"],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "The harness binds the real XRPC client to the Fetch implementation created for each exchange. The Web handler and response streams must stay within that scope.",
    files: [
      "packages/atproto/test/XrpcClient.test.ts",
      "packages/atproto/test/XrpcServer.test.ts",
      "packages/atproto/test/XrpcStreaming.test.ts",
    ],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "Each subscription installs the client with a dedicated WebSocket constructor to observe cancellation and close codes.",
    files: ["packages/atproto/test/XrpcSubscription.test.ts"],
    rules: { "effecttsgo/strict-effect-provide": "off" },
  },
  {
    reason:
      "npm prepack runs on Node without Bun. rmSync removes only the package-relative dist directory before TypeScript emits the package.",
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
