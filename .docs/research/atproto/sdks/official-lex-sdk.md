---
type: Implementation
title: Official TypeScript Lexicon SDK
description: Bluesky's schema-first TypeScript stack separates Lexicon tooling, wire codecs, XRPC, and account client helpers.
tags: [typescript, lexicon, xrpc]
sources:
  - id: lex-guide
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex/README.md
    title: Official Lexicon SDK documentation
  - id: installer
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-installer/README.md
    title: Lexicon resolver and installer
  - id: schema
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-schema/README.md
    title: Lexicon runtime schema package
  - id: agent
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/agent.ts
    title: XRPC agent and transport interfaces
  - id: xrpc
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/xrpc.ts
    title: Low-level XRPC request and response paths
  - id: xrpc-tests
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/xrpc.test.ts
    title: Official XRPC client tests
  - id: subscribe-tests
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/subscription.test.ts
    title: Official XRPC subscription tests
  - id: refs-tests
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-builder/src/ref-resolver.test.ts
    title: Lexicon generator reference-resolution tests
---

# Official TypeScript Lexicon SDK

## From Lexicon document to operation

`@atproto/lex` bundles the `lex` CLI and re-exports runtime packages. `lex install` resolves definitions into local JSON, tracks their CIDs in `lexicons.json`, and checks the pinned inputs in CI. The installer can use local files or resolve Lexicons from the network. `lex build` compiles those documents into TypeScript modules with runtime schema values, inferred types, and helpers. The generated runtime values come from `@atproto/lex-schema`, which implements Standard Schema and supports both generated and handwritten definitions. Generated modules can target the runtime schema package directly, so the CLI can remain a development dependency.[^installer][^schema][^lex-guide]

The runtime distinguishes Lexicon schemas from data representations and wire encoding. `lex-data` models values such as CIDs and blob references, while `lex-json` and `lex-cbor` handle their respective encodings. A query or procedure schema carries the operation contract into `xrpc(service, method, options)` or `Client.call(method, options)`. The account-oriented `Client` also offers CRUD and batch helpers that accept a generated record schema and infer the record's type.[^lex-guide][^xrpc]

## Request and session boundaries

The base `Agent` supplies a Fetch-compatible handler for RPC paths and may supply an account DID and a WebSocket handler. A service URL also suffices for public calls. An OAuth session or an app-password session can supply the authenticated handler. Per-request configuration can select a service proxy, which is useful when the user is authenticated with their PDS and the procedure belongs to a downstream service.[^agent][^lex-guide]

The modern HTTP client defaults to response schema validation and strict AT data decoding. Request validation is configurable. Binary payloads have a streaming API. `xrpcSafe` returns a discriminated result with distinct upstream error responses, invalid responses, and client-side failures. Response errors can be narrowed to codes declared by the operation while retaining general upstream failures. This gives an Effect error model two useful axes of detail, the failure stage and the server's protocol error code.[^lex-guide][^xrpc]

Subscriptions use `xrpcSubscribe` from the optional `lex-rpc/subscription` entry point. The iterator opens on demand and closes when iteration ends. The WebSocket handler owns reconnection, and a parameter supplier can recalculate the resume cursor on reconnect. The subscription decodes and validates frames against the operation definition. The caller decides which handled events should advance its durable checkpoint.[^lex-guide][^subscribe-tests]

## Source paths to reuse in research

- XRPC tests exercise GET query serialization, streaming and typed binary bodies, a malformed success body, missing or wrong media types, and the difference between strict data decoding and schema validation.[^xrpc-tests]
- Subscription tests cover frame handling and connection lifecycle. Generator tests cover resolving reference targets from the document set.[^subscribe-tests][^refs-tests]

Compare the explicit operation values with [atcute's two call styles](atcute.md) and the bundled namespace methods on the [legacy Agent](official-legacy-api.md).

[^lex-guide]: [Official Lexicon SDK documentation](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex/README.md)

[^installer]: [Lexicon resolver and installer](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-installer/README.md)

[^schema]: [Lexicon runtime schema package](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-schema/README.md)

[^agent]: [XRPC agent and transport interfaces](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/agent.ts)

[^xrpc]: [Low-level XRPC request and response paths](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/xrpc.ts)

[^xrpc-tests]: [Official XRPC client tests](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/xrpc.test.ts)

[^subscribe-tests]: [Official XRPC subscription tests](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-rpc/src/subscription.test.ts)

[^refs-tests]: [Lexicon generator reference-resolution tests](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/lex/lex-builder/src/ref-resolver.test.ts)
