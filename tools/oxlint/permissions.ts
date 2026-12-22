// Native rules lack per-operation options. The strict pass checks both lists
// against the actual diagnostics and rejects duplicate or unused entries.
export const nativeSites = [
  {
    file: "apps/client/previewGateway.ts",
    rule: "effecttsgo/node-builtin-import",
    reason:
      "Vite's preview bridge preserves native HTTP navigation headers and streams.",
    operations: [
      'import { request, type IncomingMessage, type ServerResponse } from "node:http";',
    ],
  },
  {
    file: "apps/client/test/TwoPds.test.ts",
    rule: "effecttsgo/async-function",
    reason: "Playwright's route callbacks and browser actions use promises.",
    operations: [
      "signIn",
      "signIn.start",
      "publish",
      "afterAll",
      "beforeAll",
      '"read-only viewer" beforeEach(context)',
      "it keeps every service visible at double text size",
      "it distinguishes the selected service in forced colors",
      "it explores a bundled publish trace through the diagram without sending telemetry",
      "it replays the six steps in the diagram and waterfall with reduced motion",
      "it stops replay on demand or when exploring a service or span",
      "it holds the open record without polling until the viewer resumes",
      "it announces removal of the focused post and returns focus to the timeline",
      "it keeps the record open and focused across failed polls, recovery and edits",
      "checkInspector",
      'it.skipIf(viewerTest !== "1") hydrates the read-only Compose viewer behind HTTPS without initiating OAuth',
      "verifyDeviceCookies",
      "refreshUntil",
      "refreshUntil expect.poll",
      '"%s browser OAuth" beforeEach(context)',
      '"%s browser OAuth" beforeEach()',
      "it uses both PDSes and restores the author to edit and delete on the combined timeline",
      "publishedTrace",
      "publishWithDelayedReceipt",
      "publishWithDelayedReceipt.firstRead page.waitForResponse",
      "publishWithDelayedReceipt page.route(writePath)",
      "publishWithDelayedReceipt page.waitForResponse",
      "verifyTraceReceipt",
      "verifySpanFilters",
      '"%s live telemetry" beforeEach(context)',
      '"%s live telemetry" beforeEach()',
      "it shows a live Create post waterfall after the trace reader recovers",
      "page.route(traceRoute)",
    ],
  },
  {
    file: "apps/client/test/TwoPds.test.ts",
    rule: "eslint/no-await-in-loop",
    reason:
      "A single Playwright page must finish each viewport change and replay step in order.",
    operations: [
      "const width: page.setViewportSize",
      "const width: flow.evaluate",
      "const width: page.evaluate(pageWidth)",
      "const [service, action]: current.getByText(action, { exact: true }).waitFor",
      "const [service, action]: expect.poll(() => current.evaluate(inViewport)).toBe",
      "const [service, action]: stop.evaluate(inViewport)",
      "const [service, action]: stop.evaluate",
      "const [service, action]: page.getByText(/Waiting for the next poll took 81%/u).waitFor",
      'const [service, action]: diagram.getByRole("button", { name: service, pressed: true }).waitFor',
      "const [service, action]: page.locator('.recording-row[data-highlight=\"true\"]').count",
      "const [service, action]: diagram.evaluate",
      "const [service, action]: page.clock.fastForward",
    ],
  },
  {
    file: "apps/client/test/support/stack.ts",
    rule: "effecttsgo/global-fetch",
    reason:
      "The HTTPS proxy forwards a native request body with manual redirects. Readiness checks use the same Fetch API with abort signals.",
    operations: [
      "startHttpsPreview.fetch: fetch(upstream + url.pathname + url.search)",
      "startStack.start.ready.response: fetch(url)",
    ],
  },
  {
    file: "apps/pds/src/pds/LocalOAuth.ts",
    rule: "effecttsgo/global-fetch",
    reason:
      "The issuer middleware requires a Node HTTP listener and a Fetch implementation including preconnect. Both paths enforce the same origin allowlist.",
    operations: ["issuerFetch: fetch(input)"],
  },
  {
    file: "apps/pds/src/pds/LocalOAuth.ts",
    rule: "effecttsgo/node-builtin-import",
    reason:
      "The issuer middleware requires a Node HTTP listener and a Fetch implementation including preconnect. Both paths enforce the same origin allowlist.",
    operations: ['import { createServer } from "node:http";'],
  },
  {
    file: "packages/atproto/scripts/clean.mjs",
    rule: "effecttsgo/node-builtin-import",
    reason:
      "npm prepack runs on Node without Bun. rmSync removes only the package-relative dist directory before TypeScript emits the package.",
    operations: ['import { rmSync } from "node:fs";'],
  },
  {
    file: "packages/atproto/src/internal/signedRepo.ts",
    rule: "typescript/no-unsafe-type-assertion",
    reason:
      "The optional peer is loaded by computed import for browser builds. Its LexMap type omits signed 64-bit bigint values that prepareMap range-checks for the writer.",
    operations: [
      "(await import(/* @vite-ignore */ referencePackage)) as typeof Reference",
      "(yield* prepareMap(operation.record).pipe( Effect.mapError(invalidRecord), )) as typeof operation.record",
    ],
  },
  {
    file: "test/reference-pds/lex-probe.mjs",
    rule: "effecttsgo/global-fetch",
    reason:
      "The reverse probe launches Bun and verifies the raw CAR with the official SDK, independently of our client.",
    operations: [
      'health: fetch(origin + "/health")',
      'response: fetch(origin + "/xrpc/com.atproto." + query)',
      "hosted: fetch(status + repo)",
      'absent: fetch(status + "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb")',
      'response: fetch(origin + "/xrpc/com.atproto.sync.getRepo?did=" + repo)',
    ],
  },
  {
    file: "test/reference-pds/lex-probe.mjs",
    rule: "effecttsgo/node-builtin-import",
    reason:
      "The reverse probe launches Bun and verifies the raw CAR with the official SDK, independently of our client.",
    operations: [
      'import { spawn } from "node:child_process";',
      'import { randomBytes } from "node:crypto";',
      'import { mkdtemp, rm } from "node:fs/promises";',
      'import { join } from "node:path";',
      'import { setTimeout as delay } from "node:timers/promises";',
    ],
  },
  {
    file: "test/reference-pds/lex-probe.mjs",
    rule: "eslint/no-await-in-loop",
    reason:
      "Poll one server until ready, then issue the ordered reference-client probes.",
    operations: [
      'poll: fetch(origin + "/health", { signal }).catch',
      "poll: delay",
      "const query: fetch",
      "const query: response.text",
    ],
  },
  {
    file: "test/reference-pds/reference-pds.ts",
    rule: "effecttsgo/async-function",
    reason:
      "The reference PDS requires a Node listener, temporary storage and random credentials. Its async callbacks publish PLC operations and use native fetch to create the fixture accounts.",
    operations: [
      "listen",
      "readOperation",
      "startReferencePds",
      "startReferencePds.handlePlc",
      "startReferencePds.close",
      "startReferencePds.createAccount",
    ],
  },
  {
    file: "test/reference-pds/reference-pds.ts",
    rule: "effecttsgo/global-fetch",
    reason:
      "The reference PDS requires a Node listener, temporary storage and random credentials. Its async callbacks publish PLC operations and use native fetch to create the fixture accounts.",
    operations: [
      "startReferencePds.createAccount.created: fetch(`${origin}/xrpc/com.atproto.server.createAccount`)",
    ],
  },
  {
    file: "test/reference-pds/reference-pds.ts",
    rule: "effecttsgo/node-builtin-import",
    reason:
      "The reference PDS requires a Node listener, temporary storage and random credentials. Its async callbacks publish PLC operations and use native fetch to create the fixture accounts.",
    operations: [
      'import { randomBytes } from "node:crypto";',
      'import { mkdtemp, rm } from "node:fs/promises";',
      'import { createServer, type IncomingMessage, type ServerResponse, } from "node:http";',
      'import { join } from "node:path";',
    ],
  },
  {
    file: "test/reference-pds/sync-probe.ts",
    rule: "effecttsgo/node-builtin-import",
    reason:
      "The sync probe uses pinned HTTP and WebSocket adapters and launches a separate Node process to isolate the packed client from the PDS.",
    operations: ['import { execFile } from "node:child_process";'],
  },
  {
    file: "tools/demo/setup.mjs",
    rule: "effecttsgo/node-builtin-import",
    reason:
      "Exclusive creation protects the local signing keys from accidental replacement.",
    operations: [
      'import { randomBytes } from "node:crypto";',
      'import { closeSync, fsyncSync, linkSync, openSync, readdirSync, unlinkSync, writeFileSync, } from "node:fs";',
      'import { readFile } from "node:fs/promises";',
    ],
  },
  {
    file: "tools/demo/viewer.mjs",
    rule: "effecttsgo/async-function",
    reason:
      "Bun's static gateway forwards a native Response stream with a fixed destination.",
    operations: ["viewer.fetch"],
  },
  {
    file: "tools/demo/viewer.mjs",
    rule: "effecttsgo/global-fetch",
    reason:
      "Bun's static gateway forwards a native Response stream with a fixed destination.",
    operations: ["viewer.fetch.response: fetch(target)"],
  },
];

export const hostSites = [
  {
    file: "apps/client/src/client.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "The hydration entry point supplies window to Browser.layer. The layer owns DOM and location access.",
    operations: ["launch: Browser.layer(window)"],
  },
  {
    file: "apps/client/test/support/page.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "Playwright serializes these callbacks into Chromium. They compare the document width with window.innerWidth and read the page performance clock for trace timing.",
    operations: [
      "viewportFits: document.documentElement.scrollWidth",
      "pageWidth: document.documentElement.scrollWidth",
      "viewportFits: window.innerWidth",
      "browserTimestamp: performance.timeOrigin",
      "browserTimestamp: performance.now()",
      "viewportFits: window.innerWidth property",
    ],
  },
  {
    file: "apps/client/test/support/stack.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "Bun owns loopback test servers, TLS files and child processes. Native fetch forwards the incoming body and probes each child before tests run.",
    operations: [
      "startHttpsPreview.fetch: fetch(upstream + url.pathname + url.search)",
      "startStack.start.ready.response: fetch(url)",
      "serveLoopback: Bun.serve()",
      "startHttpsPreview.openssl: Bun.spawn()",
      "startHttpsPreview: Bun.serve()",
      "startHttpsPreview: Bun.file(key)",
      "startHttpsPreview: Bun.file(cert)",
      "buildViewer.build: Bun.spawn()",
      "buildViewer.build: Bun.env",
      "startStack.start.child: Bun.spawn()",
      "startStack.start.child: Bun.env",
    ],
  },
  {
    file: "apps/pds/src/pds/LocalOAuth.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "The provider requires Fetch with preconnect and OAuthError for denied endpoints or metadata. Key generation, Bun password hashing and token validation can reject.",
    operations: [
      "issuerFetch: typeof fetch",
      "issuerFetch: fetch(input)",
      "issuerFetch: fetch.preconnect(url)",
      "issuerFetch: typeof fetch.preconnect",
      "localOAuth: Bun.password.hash()",
    ],
  },
  {
    file: "apps/pds/src/pds/OAuthStore.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "The provider calls Bun.password.verify for the hash produced during local issuer setup.",
    operations: ["localOAuthStore.authenticateAccount: Bun.password.verify()"],
  },
  {
    file: "packages/atproto/scripts/lexicon.mjs",
    rule: "eslint/no-restricted-globals",
    reason:
      "The generator uses Bun.spawnSync to send the entire generated source to oxfmt and capture both output and diagnostics.",
    operations: ["run.formatted: Bun.spawnSync()"],
  },
  {
    file: "packages/atproto/src/SigningKey.ts",
    rule: "typescript/no-restricted-types",
    reason:
      "The peer calls sign directly. Keep its Promise return type in this type-only contract.",
    operations: [
      "SigningKey.sign: readonly sign: (bytes: Uint8Array) => Promise<Uint8Array>;",
    ],
  },
  {
    file: "packages/atproto/src/internal/cid.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "The portable CID codec uses the host Web Crypto digest. A rejected digest must become a typed codec failure.",
    operations: ["isCidForBytes: crypto.subtle.digest()"],
  },
  {
    file: "packages/atproto/src/internal/definition.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "Synchronous descriptor constructors reject invalid definitions before any Effect runs.",
    operations: ["invalidDefinition: TypeError()"],
  },
  {
    file: "packages/atproto/test/support/properties.ts",
    rule: "eslint/no-restricted-globals",
    reason:
      "The test oracle uses Web Crypto directly to check CIDs independently of the SDK digest implementation. The native digest can reject.",
    operations: ["identify.digest: crypto.subtle.digest()"],
  },
];
