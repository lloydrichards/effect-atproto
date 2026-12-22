// Each permission matches one direct call site in its source file.
export const runtimeAdapters = [
  {
    file: "apps/client/test/support/fixture.ts",
    reason:
      "Vitest owns cancellation and teardown. The adapter starts and joins a fiber, closes its scope, and translates rejected Playwright, Vite and Bun operations.",
    bridges: ["fixture: tryPromise(run)"],
    operations: [
      "runFork(program.pipe(Effect.provide(BunFileSystem.layer)), { signal: context.signal })",
      "runPromise(Fiber.interrupt(fiber))",
      "runPromise(Fiber.join(fiber))",
      "runPromise(Scope.close(scope, Exit.void))",
    ],
  },
  {
    file: "apps/client/vite.config.ts",
    reason:
      "Vite resolves plugin promises before starting the server. Both optional gateways validate configuration in Effect.",
    bridges: [],
    operations: [
      "runPromise(telemetryGateway(env))",
      "runPromise(previewGateway(env))",
    ],
  },
  {
    file: "apps/client/previewGateway.ts",
    reason:
      "Vite middleware starts one fiber per request. Buffering the upstream Node response can reject and interruption must destroy the response.",
    bridges: ["forward.payload: tryPromise(buffer())"],
    operations: ["runFork(forwardRequest)"],
  },
  {
    file: "apps/client/src/BrowserLogin.ts",
    reason:
      "OAuth invokes handle resolution and tracing outside Effect. Client construction and callback parsing can throw, while loading, session operations and disposal return promises.",
    bridges: [
      "tracedResourceFetch.send.attempt: tryPromise(sendAttempt)",
      'make.oauth: tryPromise(import("@atproto/oauth-client-browser"))',
      "make.oauth: try(new BrowserOAuthClient)",
      "make.oauth: tryPromise(client.dispose())",
      "make.restore.result: tryPromise(client.init())",
      "make.restore.params: try(client.readCallbackParams())",
      "make.restore.result: tryPromise(client.initCallback())",
      "make.restore.session: tryPromise(client.restore())",
      "make.select.session: tryPromise(client.restore())",
      "make.begin.url: tryPromise(client.authorize())",
      "make.boundClient: tryPromise(session.getTokenInfo())",
      "make.boundClient.send: tryPromise(resource.fetchHandler())",
    ],
    operations: ["runPromise(attempt)", "runPromise(lookup, cancellation)"],
  },
  {
    file: "apps/client/src/PreviewTransport.ts",
    reason:
      "The Fetch callback must reject blocked destinations. Browser storage access and location assignment can throw synchronously.",
    bridges: [
      "browser.readAccount: try(host.localStorage.getItem())",
      "browser.saveAccount: try(host.localStorage.setItem())",
      "browser.authorize: try(host.location.assign())",
    ],
    operations: ["runPromise(blocked)"],
  },
  {
    file: "packages/atproto/scripts/example.mjs",
    reason:
      "Node starts the example without a platform package and must await Web handler disposal before exiting.",
    bridges: ["queryStatus.app: tryPromise(handler.dispose())"],
    operations: ["runPromise(queryStatus.pipe(Effect.provide(client)))"],
  },
  {
    file: "packages/atproto/test/support/http.ts",
    reason:
      "The fake Fetch must return a native promise and reject unscripted requests. Web handler disposal and body reads can reject.",
    bridges: ["web: tryPromise(run)"],
    operations: [
      "runPromise(Effect.succeed(response))",
      "runPromise(unexpected)",
    ],
  },
  {
    file: "apps/client/src/client.ts",
    reason: "Browser hydration starts the root fiber.",
    bridges: [],
    operations: ["runFork(launch)"],
  },
];

export const runtime = [
  ...runtimeAdapters,
  {
    file: "tools/oxlint/audit.mjs",
    reason:
      "The audit checks source paths on disk and encodes the requested JSON report.",
    operations: ["runPromise(findSources)", "runPromise(encode(json))"],
  },
  {
    file: "tools/oxlint/check-directives.mjs",
    reason:
      "The directive check reads workspace files before comparing suppressions.",
    operations: ["runPromise(checkDirectives)"],
  },
  {
    file: "tools/oxlint/check-policy.mjs",
    reason: "The policy check reads expected violations from fixture files.",
    operations: ["runPromise(readExpectations)"],
  },
  {
    file: "tools/oxlint/check-ratchet.mjs",
    reason:
      "The ratchet writes temporary rule examples before linting and deletes them afterwards.",
    operations: ["runPromise(writeFixtures)", "runPromise(removeFixtures)"],
  },
  {
    file: "tools/demo/setup.mjs",
    reason:
      "The container publishes Relay configuration and initializes the two accounts.",
    operations: [
      "runPromise(encodeSources)",
      "runPromise(generateCredentials)",
    ],
  },
  {
    file: "test/interop/fixtures.mjs",
    reason:
      "Only the command branch runs the fixture suite. Imports expose the same checks as effects.",
    operations: ["runPromise(fixtureCommand)"],
  },
  {
    file: "test/reference-pds/lex-probe.mjs",
    reason:
      "The Node launcher reads PATH for its child and uses the Effect clock for the record timestamp.",
    operations: [
      'runPromise(Config.String("PATH"))',
      "runPromise(DateTime.now)",
    ],
  },
  {
    file: "test/reference-pds/sync-probe.ts",
    reason:
      "The standalone Node probe awaits the scoped SDK program and server shutdown.",
    operations: ["runPromise(probe.pipe(Effect.provide(layer)))"],
  },
];

// TS-Go checks inline provision. Pin the reusable, data-last providers too.
export const providers = [
  {
    file: "apps/appview/test/AppView.test.ts",
    reason:
      "Replay needs a fresh repository and Relay store per case. The socket checks use the host constructor for each connection.",
    operations: [
      "withReplay = provide(replayLayer)",
      "withSockets = provide(Socket.layerWebSocketConstructorGlobal)",
    ],
  },
  {
    file: "apps/client/test/TimelineObservation.test.ts",
    reason:
      "Closing the Relay exporter flushes the spans before the collector is inspected.",
    operations: ['withRelayTelemetry = provide(serverPostTelemetry("relay"))'],
  },
  {
    file: "apps/pds/test/Pds.test.ts",
    reason: "Corruption tests reopen the same database after tampering.",
    operations: [
      "withRepoDatabase = provide(SqliteClient.layer({ filename }))",
    ],
  },
  {
    file: "apps/relay/test/Identity.test.ts",
    reason:
      "The rotation scenario reopens the store on the same connection and verifies signed writes in a separate scope.",
    operations: [
      "withStore = provide(RelayStore.layer([source]))",
      "withSignedRepo = provide(SignedRepo.Repository.layer)",
    ],
  },
  {
    file: "apps/relay/test/Relay.test.ts",
    reason:
      "Resolve against the scenario's HTTP service and reopen the saved database to inspect the durable checkpoint.",
    operations: [
      "withResolver = provide(resolverLayer)",
      "reopen = provide(savedStore)",
    ],
  },
  {
    file: "apps/relay/test/Store.test.ts",
    reason:
      "Store tests need an isolated database or a shared connection for reopening. Both acquisitions run inside the test timeout.",
    operations: [
      "withSqlite = provide(memory)",
      "withDatabase = provide(database)",
    ],
  },
  {
    file: "apps/relay/test/support/provider.ts",
    reason:
      "Create a private Relay store after the scenario has bound its provider ports.",
    operations: ["withRelayDatabase = provide(database(sources))"],
  },
  {
    file: "apps/relay/test/support/server.ts",
    reason:
      "Capture rejection logs only for one subscription and open the requested SQLite file only for the inspection.",
    operations: [
      "withTestLog = provide(Logger.layer([logger]))",
      "withSqlite = provide(SqliteClient.layer({ filename }))",
    ],
  },
  {
    file: "packages/atproto/test/Identity.test.ts",
    reason:
      "Each resolution uses its own scripted HTTP responses and DNS settings.",
    operations: [
      "withResolver = provide(Identity.Resolver.layer(options).pipe(Layer.provideMerge(http.layer)))",
    ],
  },
  {
    file: "packages/atproto/test/support/http.ts",
    reason:
      "The SDK tests use the real client over the Fetch implementation or socket constructor supplied by each exchange.",
    operations: [
      "withXrpcClient = provide(XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)))",
    ],
  },
];
