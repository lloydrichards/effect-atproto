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
      "Bun owns loopback test servers, TLS files and child processes. Native fetch forwards the incoming body and probes each child before tests run.",
    files: ["apps/client/test/support/stack.ts"],
    rules: {
      "eslint/no-restricted-globals": ["error", restricted("Bun", "fetch")],
    },
  },
  {
    reason:
      "Playwright serializes these callbacks into Chromium. They compare the document width with window.innerWidth and read the page performance clock for trace timing.",
    files: ["apps/client/test/support/page.ts"],
    rules: {
      "eslint/no-restricted-globals": [
        "error",
        restricted("document", "window", "innerWidth", "performance"),
      ],
    },
  },
  {
    reason:
      "Vitest owns cancellation and teardown. The adapter starts and joins a fiber, closes its scope, and translates rejected Playwright, Vite and Bun operations.",
    files: ["apps/client/test/support/fixture.ts"],
    rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
  },
  {
    reason:
      "Vite resolves plugin promises before starting the server. Both optional gateways validate configuration in Effect.",
    files: ["apps/client/vite.config.ts"],
    rules: { "boundary/interop": ["error", ["run"]] },
  },
  {
    reason:
      "Vite middleware starts one fiber per request. Buffering the upstream Node response can reject and interruption must destroy the response.",
    files: ["apps/client/previewGateway.ts"],
    rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
  },
  {
    reason:
      "OAuth invokes handle resolution and tracing outside Effect. Client construction and callback parsing can throw, while loading, session operations and disposal return promises.",
    files: ["apps/client/src/BrowserLogin.ts"],
    rules: { "boundary/interop": ["error", ["run", "try", "tryPromise"]] },
  },
  {
    reason:
      "The Fetch callback must reject blocked destinations. Browser storage access and location assignment can throw synchronously.",
    files: ["apps/client/src/PreviewTransport.ts"],
    rules: { "boundary/interop": ["error", ["run", "try"]] },
  },
  {
    reason:
      "Node starts the example without a platform package and must await Web handler disposal before exiting.",
    files: ["packages/atproto/scripts/example.mjs"],
    rules: { "boundary/interop": ["error", ["run", "tryPromise"]] },
  },
  {
    reason:
      "The test oracle uses Web Crypto directly to check CIDs independently of the SDK digest implementation. The native digest can reject.",
    files: ["packages/atproto/test/support/properties.ts"],
    rules: {
      "boundary/interop": ["error", ["tryPromise"]],
      "eslint/no-restricted-globals": ["error", restricted("crypto")],
    },
  },
  {
    reason:
      "The fake Fetch must return a native promise and reject unscripted requests. Web handler disposal and body reads can reject.",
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
    reason:
      "The portable CID codec uses the host Web Crypto digest. A rejected digest must become a typed codec failure.",
    files: ["packages/atproto/src/internal/cid.ts"],
    rules: {
      "boundary/interop": ["error", ["tryPromise"]],
      "eslint/no-restricted-globals": ["error", restricted("crypto")],
    },
  },
  {
    reason:
      "The repository layer loads its optional implementation only on demand. A rejected dynamic import must fail layer acquisition.",
    files: ["packages/atproto/src/SignedRepo.ts"],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason:
      "A rejected authenticated response must release its Web stream. Cancellation returns a promise and must preserve the original failure.",
    files: ["packages/atproto/src/XrpcSession.ts"],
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
      "The provider requires Fetch with preconnect and OAuthError for denied endpoints or metadata. Key generation, Bun password hashing and token validation can reject.",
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
    reason:
      "The provider calls Bun.password.verify for the hash produced during local issuer setup.",
    files: ["apps/pds/src/pds/OAuthStore.ts"],
    rules: { "eslint/no-restricted-globals": ["error", restricted("Bun")] },
  },
  {
    reason:
      "The optional repository peer reads, signs and verifies asynchronously. Its rejected operations become typed repository errors.",
    files: ["packages/atproto/src/internal/signedRepo.ts"],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason:
      "The independent reference reader verifies the PDS export and creates the test signing key using asynchronous peer APIs.",
    files: ["apps/pds/test/Pds.test.ts"],
    rules: { "boundary/interop": ["error", ["tryPromise"]] },
  },
  {
    reason:
      "The test creates a fresh key through the asynchronous reference SDK before signing and reopening the repository.",
    files: ["packages/atproto/test/SignedRepo.test.ts"],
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
      "The OAuth provider converts its own invalid request, credential and grant exceptions into protocol responses. Returning an Effect would bypass that contract.",
    files: ["apps/pds/src/pds/OAuthStore.ts", "tools/oxlint/fixtures/oauth.ts"],
    rules: { "boundary/typed-failure": ["error", "oauth-store"] },
  },
  {
    reason:
      "The hydration entry point supplies window to Browser.layer. The layer owns DOM and location access.",
    files: ["apps/client/src/client.ts", "tools/oxlint/fixtures/browser.ts"],
    rules: {
      "eslint/no-restricted-globals": ["error", restricted("window")],
    },
  },
  {
    reason:
      "The generator uses Bun.spawnSync to send the entire generated source to oxfmt and capture both output and diagnostics.",
    files: [
      "packages/atproto/scripts/lexicon.mjs",
      "tools/oxlint/fixtures/cli.ts",
    ],
    rules: {
      "eslint/no-restricted-globals": ["error", restricted("Bun")],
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
