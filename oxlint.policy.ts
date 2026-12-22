import { Array as Arr } from "effect";
import { defineConfig } from "oxlint";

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

// Run alongside the intentionally failing fixtures. All app and package diagnostics fail.
export default defineConfig({
  categories: { correctness: "off" },
  plugins: ["eslint", "typescript"],
  jsPlugins: [{ name: "boundary", specifier: "./tools/oxlint/boundaries.ts" }],
  ignorePatterns: ["**/dist/**", "**/build/**", "**/coverage/**"],
  overrides: [
    {
      // The local stack owns subprocesses, test ports and the HTTPS forwarding server.
      files: ["apps/client/test/support/stack.ts"],
      rules: {
        "eslint/no-restricted-globals": ["error", restricted("Bun", "fetch")],
      },
    },
    {
      // Playwright evaluates these self-contained functions in Chromium.
      files: ["apps/client/test/support/page.ts"],
      rules: {
        "eslint/no-restricted-globals": [
          "error",
          restricted("document", "window", "innerWidth", "performance"),
        ],
      },
    },
    {
      // Bun hosts the controlled Tempo and telemetry endpoints.
      files: [
        "apps/client/test/TimelineObservation.test.ts",
        "apps/client/test/TelemetryGateway.test.ts",
      ],
      rules: { "eslint/no-restricted-globals": ["error", restricted("Bun")] },
    },
    {
      // Vitest runs the fixture and waits for its scope. Playwright, Vite and Bun expose promises.
      files: ["apps/client/test/support/fixture.ts"],
      rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
    },
    {
      // Vite accepts asynchronous plugins and reports configuration failures.
      files: ["apps/client/vite.config.ts"],
      rules: { "boundary/interop": ["error", ["run"]] },
    },
    {
      // Vite middleware starts a request fiber and consumes Node response streams.
      files: ["apps/client/previewGateway.ts"],
      rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
    },
    {
      // OAuth owns native callbacks for handle resolution and request tracing and a disposable browser client.
      files: ["apps/client/src/BrowserLogin.ts"],
      rules: { "boundary/interop": ["error", ["run", "try", "tryPromise"]] },
    },
    {
      // The browser adapter implements Fetch rejection and catches storage and navigation failures.
      files: ["apps/client/src/PreviewTransport.ts"],
      rules: { "boundary/interop": ["error", ["run", "try"]] },
    },
    {
      // The consumer fixture writes generated modules in a temporary project.
      files: ["packages/atproto/test/fixtures/lexicons/generate.mjs"],
      rules: {
        "boundary/interop": ["error", ["run"]],
        "eslint/no-restricted-globals": ["error", restricted("Bun")],
      },
    },
    {
      // CLI entry points read generated files and close the example Web handler.
      files: [
        "packages/atproto/scripts/lexicon.mjs",
        "packages/atproto/scripts/example.mjs",
      ],
      rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
    },
    {
      // Property runner and independent Web Crypto fixture oracle.
      files: ["packages/atproto/test/support/properties.ts"],
      rules: {
        "boundary/interop": ["error", ["run", "tryPromise"]],
        "eslint/no-restricted-globals": ["error", restricted("crypto")],
      },
    },
    {
      // Fetch fixtures implement the native callback and consume Web response bodies.
      files: ["packages/atproto/test/support/http.ts"],
      rules: { "boundary/interop": ["error", ["tryPromise", "run"]] },
    },
    {
      // Synchronous descriptor constructors reject invalid definitions before any Effect runs.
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
      // CBOR reads user getters, fatal UTF-8 and bounded DataViews, and allocates byte buffers.
      files: ["packages/atproto/src/internal/cbor.ts"],
      rules: { "boundary/interop": ["error", ["try"]] },
    },
    {
      // ArrayBuffer allocation can fail for a large archive.
      files: ["packages/atproto/src/Car.ts"],
      rules: { "boundary/interop": ["error", ["try"]] },
    },
    {
      // Web Crypto supplies the platform digest implementation.
      files: ["packages/atproto/src/internal/cid.ts"],
      rules: {
        "boundary/interop": ["error", ["tryPromise"]],
        "eslint/no-restricted-globals": ["error", restricted("crypto")],
      },
    },
    {
      // The repository layer imports its optional peer. XrpcSession cancels rejected Web response bodies.
      files: [
        "packages/atproto/src/SignedRepo.ts",
        "packages/atproto/src/XrpcSession.ts",
      ],
      rules: { "boundary/interop": ["error", ["tryPromise"]] },
    },
    {
      // The peer calls sign directly. Keep its Promise return type in this type-only contract.
      files: ["packages/atproto/src/SigningKey.ts"],
      rules: { "typescript/no-restricted-types": "off" },
    },
    {
      // Startup loads the optional OAuth module and imports the configured signing key.
      files: ["apps/pds/src/index.ts"],
      rules: { "boundary/interop": ["error", ["tryPromise"]] },
    },
    {
      // The loopback OAuth provider requires native fetch and throws OAuthError from its callbacks.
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
      // The provider calls this password verifier directly.
      files: ["apps/pds/src/pds/OAuthStore.ts"],
      rules: { "eslint/no-restricted-globals": ["error", restricted("Bun")] },
    },
    {
      // The optional repository peer signs and reads asynchronously. Tests call the reference SDK directly.
      files: [
        "packages/atproto/src/internal/signedRepo.ts",
        "apps/pds/test/Pds.test.ts",
        "packages/atproto/test/SignedRepo.test.ts",
      ],
      rules: { "boundary/interop": ["error", ["tryPromise"]] },
    },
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
      files: ["apps/client/src/client.ts", "tools/oxlint/fixtures/entry.ts"],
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
