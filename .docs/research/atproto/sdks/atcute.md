---
type: Implementation
title: atcute TypeScript SDK
description: atcute composes a small XRPC client with optional schema packages, vendoring, session handlers, and repo and sync packages.
tags: [typescript, lexicon, xrpc]
sources:
  - id: package-map
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/README.md
    title: atcute package map
  - id: client-guide
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/client/README.md
    title: atcute XRPC client documentation
  - id: client-code
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/client/lib/client.ts
    title: atcute XRPC client implementation
  - id: codegen
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/lexicons/lex-cli/README.md
    title: atcute Lexicon tooling and vendoring
  - id: browser
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/oauth/browser-client/README.md
    title: atcute browser OAuth client
  - id: node
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/oauth/node-client/README.md
    title: atcute Node OAuth client
  - id: password
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/password-session/README.md
    title: atcute password session
  - id: client-tests
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/client/lib/client.test.ts
    title: atcute XRPC client tests
  - id: lockfile-tests
    resource: https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/lexicons/lex-cli/src/lockfile.test.ts
    title: atcute Lexicon lockfile tests
---

# atcute TypeScript SDK

## Two ways to call XRPC

`@atcute/client` accepts an HTTP handler. The client constructs the XRPC path, headers and body, while the handler attaches the service origin and can authenticate the request. Definition packages register TypeScript operation types by NSID. A type-only import can make `get(nsid, options)` or `post(nsid, options)` type-safe without importing the runtime definition. For calls across a trust boundary, `call(schema, options)` validates the parameters, eligible input and output against the supplied definition.[^client-guide][^client-code]

HTTP results expose `ok`, `status`, `headers`, and `data`. The `ok()` helper lifts the success data out and throws for HTTP error results. A transport rejection or schema failure can already reject the call itself. The client supports byte, blob, and readable-stream outputs. Schema validation and transport errors therefore retain distinct runtime paths even when a caller adopts the throwing convenience helper.[^client-guide][^client-code]

## Lexicon packaging and replayable builds

`@atcute/lexicons` provides runtime schema support. Separate definition packages ship `com.atproto.*`, `app.bsky.*`, and other namespaces. `@atcute/lex-cli` can generate schema modules from authored definitions, use named imports for external definitions through package metadata, and vendor Lexicons from Git or the AT Protocol network. The vendoring step records source provenance and integrity CIDs in `lex.lock.json`. Optional transitive reference discovery and frozen verification give a path to offline generation with reproducible inputs.[^package-map][^codegen]

## Authentication and optional capabilities

An app-password session or a Node OAuth session implements the same handler contract as a public HTTP handler. The browser OAuth setup creates an `OAuthUserAgent` from its session. Node OAuth allows application-defined stores and locking and can use a per-grant session ID when multiple logins for the same DID need to coexist. That distinction suggests modeling the account DID and stored grant key as separate inputs to any Effect session abstraction.[^password][^browser][^node]

Identity resolution, binary codecs, repository operations, firehose subscriptions, and Jetstream live in additional packages. The HTTP client demonstrates how applications can add these capabilities only as they need them.[^package-map]

## Source paths to reuse in research

- The client tests cover query serialization, proxy headers, invalid request parameters, invalid request bodies, and invalid successful response bodies.[^client-tests]
- The lockfile tests cover provenance and integrity representations for vendored definitions.[^lockfile-tests]

Compare the [official Lexicon SDK](official-lex-sdk.md) and see [SDK comparison](sdk-comparison.md) for design questions.

[^package-map]: [atcute package map](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/README.md)

[^client-guide]: [atcute XRPC client documentation](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/client/README.md)

[^client-code]: [atcute XRPC client implementation](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/client/lib/client.ts)

[^codegen]: [atcute Lexicon tooling and vendoring](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/lexicons/lex-cli/README.md)

[^browser]: [atcute browser OAuth client](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/oauth/browser-client/README.md)

[^node]: [atcute Node OAuth client](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/oauth/node-client/README.md)

[^password]: [atcute password session](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/password-session/README.md)

[^client-tests]: [atcute XRPC client tests](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/clients/client/lib/client.test.ts)

[^lockfile-tests]: [atcute Lexicon lockfile tests](https://github.com/mary-ext/atcute/blob/87797cfe790bd69abc6627930dbc4150fc4c2744/packages/lexicons/lex-cli/src/lockfile.test.ts)
