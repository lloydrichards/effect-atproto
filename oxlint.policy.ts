import { Array as Arr } from "effect";
import { defineConfig } from "oxlint";

// Keep native error, Promise and globalThis checks active in host adapters.
const capabilities = [
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "AggregateError",
  "EvalError",
  "ReferenceError",
  "URIError",
  "DOMException",
  "Promise",
  "globalThis",
  "window",
  "document",
  "self",
  "location",
  "navigator",
  "localStorage",
  "sessionStorage",
  "process",
  "Bun",
  "fetch",
  "WebSocket",
  "crypto",
  "Buffer",
  "performance",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
];

const restricted = (...allowed: Array<string>) => ({
  checkGlobalObject: true,
  globalObjects: ["global"],
  globals: Arr.filter(capabilities, (name) => !Arr.contains(allowed, name)),
});

// Run separately while existing uses are being removed. Keep new code clean.
export default defineConfig({
  categories: { correctness: "off" },
  plugins: ["eslint", "typescript"],
  jsPlugins: [{ name: "boundary", specifier: "./tools/oxlint/boundaries.ts" }],
  ignorePatterns: ["**/dist/**", "**/build/**", "**/coverage/**"],
  overrides: [
    {
      // @atproto/repo throws on malformed commits and returns a Promise for verification.
      files: ["apps/relay/src/SignedCommit.ts"],
      rules: { "boundary/interop": ["error", ["try", "tryPromise"]] },
    },
    {
      // The peer creates signing keys asynchronously for local PDS fixtures.
      files: ["apps/relay/test/support/signing.ts"],
      rules: { "boundary/interop": ["error", ["tryPromise"]] },
    },
    {
      files: [
        "apps/client/src/client.ts",
        "packages/atproto/scripts/lexicon.mjs",
        "tools/oxlint/fixtures/entry.ts",
      ],
      rules: { "boundary/interop": ["error", ["run"]] },
    },
    {
      files: ["tools/oxlint/fixtures/peer.ts"],
      rules: { "boundary/interop": ["error", ["tryPromise"]] },
    },
    {
      // The OAuth store must throw the peer's own failures from its callbacks.
      files: [
        "apps/pds/src/pds/OAuthStore.ts",
        "tools/oxlint/fixtures/oauth.ts",
      ],
      rules: { "boundary/typed-failure": ["error", "oauth-store"] },
    },
    {
      // Browser bootstrap owns hydration and reads the initial location.
      files: ["apps/client/src/client.ts", "tools/oxlint/fixtures/browser.ts"],
      rules: {
        "eslint/no-restricted-globals": [
          "error",
          restricted("document", "window", "location"),
        ],
      },
    },
    {
      // The OAuth peer requires a native Fetch implementation.
      files: [
        "apps/client/src/PreviewTransport.ts",
        "tools/oxlint/fixtures/transport.ts",
      ],
      rules: {
        "eslint/no-restricted-globals": [
          "error",
          restricted("window", "location", "fetch"),
        ],
      },
    },
    {
      // The generator reads the CLI and launches the formatter.
      files: [
        "packages/atproto/scripts/lexicon.mjs",
        "tools/oxlint/fixtures/cli.ts",
      ],
      rules: {
        "eslint/no-restricted-globals": ["error", restricted("process", "Bun")],
      },
    },
  ],
  rules: {
    "boundary/interop": "error",
    "boundary/typed-failure": "error",
    "eslint/no-restricted-globals": ["error", restricted()],
    "typescript/no-restricted-types": [
      "error",
      { types: { Promise: "Return an Effect from workspace operations." } },
    ],
  },
});
