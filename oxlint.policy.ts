import { Array as Arr } from "effect";
import { defineConfig, type OxlintOverride } from "oxlint";

// Adapters declare only the host capabilities their contracts require.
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
  "innerWidth",
  "innerHeight",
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

export const adapters = [
  {
    reason:
      "The local stack owns subprocesses, test ports and the HTTPS forwarding server.",
    files: ["apps/client/test/support/stack.ts"],
    rules: {
      "eslint/no-restricted-globals": ["error", restricted("Bun", "fetch")],
    },
  },
  {
    reason: "Playwright evaluates these self-contained functions in Chromium.",
    files: ["apps/client/test/support/page.ts"],
    rules: {
      "eslint/no-restricted-globals": [
        "error",
        restricted("document", "window", "innerWidth", "performance"),
      ],
    },
  },
  {
    reason: "Bun hosts the controlled Tempo and telemetry endpoints.",
    files: [
      "apps/client/test/TimelineObservation.test.ts",
      "apps/client/test/TelemetryGateway.test.ts",
    ],
    rules: { "eslint/no-restricted-globals": ["error", restricted("Bun")] },
  },
  {
    reason:
      "Vitest runs the fixture and waits for its scope. Playwright, Vite and Bun expose promises.",
    files: ["apps/client/test/support/fixture.ts"],
    rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
  },
  {
    reason:
      "Vite accepts asynchronous plugins and reports configuration failures.",
    files: ["apps/client/vite.config.ts"],
    rules: { "boundary/interop": ["error", ["run"]] },
  },
  {
    reason:
      "Vite middleware starts a request fiber and consumes Node response streams.",
    files: ["apps/client/previewGateway.ts"],
    rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
  },
  {
    reason:
      "OAuth owns native callbacks for handle resolution and request tracing and a disposable browser client.",
    files: ["apps/client/src/BrowserLogin.ts"],
    rules: { "boundary/interop": ["error", ["run", "try", "tryPromise"]] },
  },
  {
    reason:
      "The browser adapter implements Fetch rejection and catches storage and navigation failures.",
    files: ["apps/client/src/PreviewTransport.ts"],
    rules: { "boundary/interop": ["error", ["run", "try"]] },
  },
  {
    reason:
      "This standalone package consumer writes generated modules with Bun.write.",
    files: ["packages/atproto/test/fixtures/lexicons/generate.mjs"],
    rules: {
      "boundary/interop": ["error", ["run", "tryPromise"]],
      "eslint/no-restricted-globals": ["error", restricted("Bun")],
    },
  },
  {
    reason:
      "CLI entry points read generated files and close the example Web handler.",
    files: [
      "packages/atproto/scripts/lexicon.mjs",
      "packages/atproto/scripts/example.mjs",
    ],
    rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
  },
  {
    reason: "Property runner and independent Web Crypto fixture oracle.",
    files: ["packages/atproto/test/support/properties.ts"],
    rules: {
      "boundary/interop": ["error", ["run", "tryPromise"]],
      "eslint/no-restricted-globals": ["error", restricted("crypto")],
    },
  },
  {
    reason:
      "Fetch fixtures implement the native callback and consume Web response bodies.",
    files: ["packages/atproto/test/support/http.ts"],
    rules: { "boundary/interop": ["error", ["tryPromise", "run"]] },
  },
  {
    reason:
      "Synchronous descriptor constructors reject invalid definitions before any Effect runs.",
    files: [
      "packages/atproto/src/internal/definition.ts",
      "tools/oxlint/fixtures/definition.ts",
    ],
    rules: {
      "boundary/typed-failure": ["error", "definition"],
      "eslint/no-restricted-globals": ["error", restricted("TypeError")],
    },
  },
  {
    reason:
      "CBOR reads user getters, fatal UTF-8 and bounded DataViews, and allocates byte buffers.",
    files: ["packages/atproto/src/internal/cbor.ts"],
    rules: { "boundary/interop": ["error", ["try"]] },
  },
  {
    reason: "ArrayBuffer allocation can fail for a large archive.",
    files: ["packages/atproto/src/Car.ts"],
    rules: { "boundary/interop": ["error", ["try"]] },
  },
  {
    reason: "Web Crypto supplies the platform digest implementation.",
    files: ["packages/atproto/src/internal/cid.ts"],
    rules: {
      "boundary/interop": ["error", ["tryPromise"]],
      "eslint/no-restricted-globals": ["error", restricted("crypto")],
    },
  },
  {
    reason:
      "The repository layer imports its optional peer. XrpcSession cancels rejected Web response bodies.",
    files: [
      "packages/atproto/src/SignedRepo.ts",
      "packages/atproto/src/XrpcSession.ts",
    ],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason:
      "The peer calls sign directly. Keep its Promise return type in this type-only contract.",
    files: ["packages/atproto/src/SigningKey.ts"],
    rules: { "typescript/no-restricted-types": "off" },
  },
  {
    reason:
      "Startup loads the optional OAuth module and imports the configured signing key.",
    files: ["apps/pds/src/index.ts"],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason:
      "The loopback OAuth provider requires native fetch and throws OAuthError from its callbacks.",
    files: [
      "apps/pds/src/pds/LocalOAuth.ts",
      "tools/oxlint/fixtures/issuer.ts",
    ],
    rules: {
      "boundary/interop": ["error", ["tryPromise"]],
      "boundary/typed-failure": ["error", "oauth-provider"],
      "eslint/no-restricted-globals": ["error", restricted("Bun", "fetch")],
    },
  },
  {
    reason: "The provider calls this password verifier directly.",
    files: ["apps/pds/src/pds/OAuthStore.ts"],
    rules: { "eslint/no-restricted-globals": ["error", restricted("Bun")] },
  },
  {
    reason:
      "The optional repository peer signs and reads asynchronously. Tests call the reference SDK directly.",
    files: [
      "packages/atproto/src/internal/signedRepo.ts",
      "apps/pds/test/Pds.test.ts",
      "packages/atproto/test/SignedRepo.test.ts",
    ],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason:
      "@atproto/repo throws on malformed commits and returns a Promise for verification.",
    files: ["apps/relay/src/SignedCommit.ts"],
    rules: { "boundary/interop": ["error", ["try", "tryPromise"]] },
  },
  {
    reason:
      "The peer creates signing keys asynchronously for local PDS fixtures.",
    files: ["apps/relay/test/support/signing.ts"],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason: "Browser hydration starts the root fiber.",
    files: ["apps/client/src/client.ts", "tools/oxlint/fixtures/entry.ts"],
    rules: { "boundary/interop": ["error", ["run"]] },
  },
  {
    reason:
      "The peer fixture tests the permitted bridge alongside prohibited calls.",
    files: ["tools/oxlint/fixtures/peer.ts"],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason:
      "The OAuth store must throw the peer's own failures from its callbacks.",
    files: ["apps/pds/src/pds/OAuthStore.ts", "tools/oxlint/fixtures/oauth.ts"],
    rules: { "boundary/typed-failure": ["error", "oauth-store"] },
  },
  {
    reason: "Browser bootstrap owns hydration and reads the initial location.",
    files: ["apps/client/src/client.ts", "tools/oxlint/fixtures/browser.ts"],
    rules: {
      "eslint/no-restricted-globals": [
        "error",
        restricted("document", "window", "location"),
      ],
    },
  },
  {
    reason: "The generator reads the CLI and launches the formatter.",
    files: [
      "packages/atproto/scripts/lexicon.mjs",
      "tools/oxlint/fixtures/cli.ts",
    ],
    rules: {
      "eslint/no-restricted-globals": ["error", restricted("process", "Bun")],
    },
  },
] satisfies Array<OxlintOverride & { reason: string }>;

// Run alongside the intentionally failing fixtures. All app and package diagnostics fail.
export default defineConfig({
  categories: { correctness: "off" },
  plugins: ["eslint", "typescript"],
  jsPlugins: [{ name: "boundary", specifier: "./tools/oxlint/boundaries.ts" }],
  ignorePatterns: ["**/dist/**", "**/build/**", "**/coverage/**"],
  overrides: Arr.map(adapters, ({ files, rules }) => ({ files, rules })),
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
