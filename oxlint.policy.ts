import { providers, runtimeAdapters } from "./tools/oxlint/runtime.ts";
import { Array as Arr } from "effect";
import { defineConfig, type OxlintOverride } from "oxlint";

export const boundaryTargets = [
  "apps",
  "packages",
  "infra",
  "alchemy.run.ts",
  "test/interop",
  "tools/jev",
];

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

export const adapters = [
  ...Arr.map(
    runtimeAdapters,
    ({ file, reason, bridges, operations }) =>
      ({
        files: [file],
        reason,
        rules: {
          "boundary/interop": [
            "error",
            { operations: [...operations, ...bridges] },
          ],
        },
      }) satisfies OxlintOverride & { reason: string },
  ),
  {
    reason: "Exercise single-use runner permissions in the adapter fixtures.",
    files: ["tools/oxlint/fixtures/entry.ts"],
    rules: {
      "boundary/interop": [
        "error",
        {
          operations: ["runFork(program)", "runPromiseWith(context)(program)"],
        },
      ],
      "boundary/fixture-provider": [
        "error",
        { operations: ["withStore = provide(store)"] },
      ],
    },
  },
  {
    reason:
      "The test oracle uses Web Crypto directly to check CIDs independently of the SDK digest implementation. The native digest can reject.",
    files: ["packages/atproto/test/support/properties.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["identify.digest: tryPromise(crypto.subtle.digest())"] },
      ],
    },
  },
  {
    reason:
      "Synchronous descriptor constructors reject invalid definitions before any Effect runs.",
    files: ["packages/atproto/src/internal/definition.ts"],
    rules: {
      "boundary/typed-failure": [
        "error",
        "definition",
        ["invalidDefinition: TypeError(message)"],
      ],
    },
  },
  {
    reason:
      "CBOR reads user getters, fatal UTF-8 and bounded DataViews, and allocates byte buffers.",
    files: ["packages/atproto/src/internal/cbor.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["checked.result: try(run)"] },
      ],
    },
  },
  {
    reason: "ArrayBuffer allocation can fail for a large archive.",
    files: ["packages/atproto/src/Car.ts"],
    rules: {
      "boundary/interop": ["error", { operations: ["write: try(allocate)"] }],
    },
  },
  {
    reason:
      "The portable CID codec uses the host Web Crypto digest. A rejected digest must become a typed codec failure.",
    files: ["packages/atproto/src/internal/cid.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["isCidForBytes: tryPromise(crypto.subtle.digest())"] },
      ],
    },
  },
  {
    reason:
      "The repository layer loads its optional implementation only on demand. A rejected dynamic import must fail layer acquisition.",
    files: ["packages/atproto/src/SignedRepo.ts"],
    rules: {
      "boundary/interop": [
        "error",
        {
          operations: ['make: tryPromise(import("./internal/signedRepo.js"))'],
        },
      ],
    },
  },
  {
    reason:
      "A rejected authenticated response must release its Web stream. Cancellation returns a promise and must preserve the original failure.",
    files: ["packages/atproto/src/XrpcSession.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["client.http: tryPromise(responseBody.cancel())"] },
      ],
    },
  },
  {
    reason:
      "Startup loads the optional OAuth module and imports the configured signing key.",
    files: ["apps/pds/src/index.ts"],
    rules: {
      "boundary/interop": [
        "error",
        {
          operations: [
            "configuredAccount.key: tryPromise(Secp256k1Keypair.import())",
            'configuredAccount.oauth: tryPromise(import("./pds/LocalOAuth.js"))',
          ],
        },
      ],
    },
  },
  {
    reason:
      "The provider requires Fetch with preconnect and OAuthError for denied endpoints or metadata. Key generation, Bun password hashing and token validation can reject.",
    files: ["apps/pds/src/pds/LocalOAuth.ts"],
    rules: {
      "boundary/interop": [
        "error",
        {
          operations: [
            "localOAuth: tryPromise(JoseKey.generate())",
            "localOAuth: tryPromise(Bun.password.hash())",
            "localOAuth.verifier.verify.token: tryPromise(provider.authenticateRequest())",
          ],
        },
      ],
      "boundary/typed-failure": [
        "error",
        "oauth-provider",
        [
          'issuerFetch.requireLocalEndpoint: OAuthError("invalid_request", "The local issuer can fetch only its own endpoints.", 400)',
          'loopbackMetadata: OAuthError("invalid_client", "Expected the local demo client.", 400)',
        ],
      ],
    },
  },
  {
    reason:
      "The optional repository peer reads, signs and verifies asynchronously. Its rejected operations become typed repository errors.",
    files: ["packages/atproto/src/internal/signedRepo.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["attempt: tryPromise(run)"] },
      ],
    },
  },
  {
    reason:
      "The independent reference reader verifies the PDS export and creates the test signing key using asynchronous peer APIs.",
    files: ["apps/pds/test/Pds.test.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["reference: tryPromise(operation)"] },
      ],
    },
  },
  {
    reason:
      "The test creates a fresh key through the asynchronous reference SDK before signing and reopening the repository.",
    files: ["packages/atproto/test/SignedRepo.test.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["signingKey: tryPromise(Secp256k1Keypair.create())"] },
      ],
    },
  },
  {
    reason:
      "@atproto/repo throws on malformed commits and returns a Promise for verification.",
    files: ["apps/relay/src/SignedCommit.ts"],
    rules: {
      "boundary/interop": [
        "error",
        {
          operations: [
            "decodeCommit: try(parseObjByDef(bytes, root, def.commit).obj)",
            "checkSignature: tryPromise(verifyCommitSig())",
          ],
        },
      ],
    },
  },
  {
    reason:
      "The peer creates signing keys asynchronously for local PDS fixtures.",
    files: ["apps/relay/test/support/signing.ts"],
    rules: {
      "boundary/interop": [
        "error",
        {
          operations: ["signingKeypair: tryPromise(Secp256k1Keypair.create())"],
        },
      ],
    },
  },
  {
    reason:
      "The peer fixture tests the permitted bridge alongside prohibited calls.",
    files: ["tools/oxlint/fixtures/peer.ts"],
    rules: {
      "boundary/interop": [
        "error",
        { operations: ["failed: tryPromise(read)", "typed: tryPromise(read)"] },
      ],
    },
  },
  {
    reason: "Check the constructor error in isolation.",
    files: ["tools/oxlint/fixtures/definition.ts"],
    rules: {
      "boundary/typed-failure": [
        "error",
        "definition",
        ['invalid: TypeError("invalid")'],
      ],
    },
  },
  {
    reason: "Check the issuer error in isolation.",
    files: ["tools/oxlint/fixtures/issuer.ts"],
    rules: {
      "boundary/typed-failure": [
        "error",
        "oauth-provider",
        ['reject: OAuthError("invalid_client")'],
      ],
    },
  },
  {
    reason: "Check the store error in isolation.",
    files: ["tools/oxlint/fixtures/oauth.ts"],
    rules: {
      "boundary/typed-failure": [
        "error",
        "oauth-store",
        ['rejectGrant: InvalidGrantError("rejected")'],
      ],
    },
  },
  {
    reason:
      "The OAuth provider converts its own invalid request, credential and grant exceptions into protocol responses. Returning an Effect would bypass that contract.",
    files: ["apps/pds/src/pds/OAuthStore.ts"],
    rules: {
      "boundary/typed-failure": [
        "error",
        "oauth-store",
        [
          'unavailable: InvalidRequestError("This issuer only supports pre-provisioned accounts.")',
          "localOAuthStore.authenticateAccount: InvalidCredentialsError(null)",
          "localOAuthStore.authenticateAccount: InvalidCredentialsError(account.did)",
          'localOAuthStore.updateRequest: InvalidGrantError("Authorization request is no longer pending.")',
          'localOAuthStore.rotateToken: InvalidGrantError("The token has already rotated or been revoked.")',
        ],
      ],
    },
  },
] satisfies Array<OxlintOverride & { reason: string }>;

// Run alongside the intentionally failing fixtures. check-policy verifies the individual host operations.
export default defineConfig({
  categories: { correctness: "off" },
  plugins: ["eslint", "typescript"],
  jsPlugins: [{ name: "boundary", specifier: "./tools/oxlint/boundaries.ts" }],
  ignorePatterns: ["**/dist/**", "**/build/**", "**/coverage/**"],
  overrides: [
    ...Arr.map(adapters, ({ files, rules }) => ({ files, rules })),
    ...Arr.map(providers, ({ file, operations }): OxlintOverride => ({
      files: [file],
      rules: { "boundary/fixture-provider": ["error", { operations }] },
    })),
  ],
  rules: {
    "boundary/interop": "error",
    "boundary/fixture-provider": "error",
    "boundary/typed-failure": "error",
    "eslint/no-restricted-globals": [
      "error",
      {
        checkGlobalObject: true,
        globalObjects: ["global"],
        globals: capabilities,
      },
    ],
    "typescript/no-restricted-types": [
      "error",
      { types: { Promise: "Return an Effect from workspace operations." } },
    ],
  },
});
