---
type: Implementation
title: First end-to-end Effect XRPC slice
description: Exercise shared XRPC descriptors for HTTP calls and WebSocket subscriptions through the public client and server.
tags: [atproto, effect, xrpc, api]
sources:
  - id: client
    resource: ../../../../packages/atproto/src/XrpcClient.ts
    title: Explicit-origin XRPC client and typed failures
  - id: descriptors
    resource: ../../../../packages/atproto/src/Xrpc.ts
    title: Shared query, procedure, and subscription descriptors
  - id: server
    resource: ../../../../packages/atproto/src/XrpcServer.ts
    title: Handler registration, status mapping, and route wiring
  - id: wire
    resource: ../../../../packages/atproto/src/internal/queryParams.ts
    title: Unary query encoding and decoding
  - id: integration
    resource: ../../../../packages/atproto/test/XrpcServer.test.ts
    title: Notes fixture through FetchHttpClient and the Effect Web handler
  - id: account-middleware
    resource: ../../../../packages/atproto/src/XrpcServer.ts
    title: Built-in account middleware and verifier contract
  - id: auth-tests
    resource: ../../../../packages/atproto/test/XrpcServer.test.ts
    title: In-process HTTP checks for the account middleware
  - id: bodies
    resource: ../../../../packages/atproto/src/Xrpc.ts
    title: Shared JSON and byte-body descriptors
  - id: streaming-tests
    resource: ../../../../packages/atproto/test/XrpcStreaming.test.ts
    title: In-process HTTP streaming and cancellation tests
  - id: loopback
    resource: ../../../../packages/atproto/test/integration/HttpStreaming.test.ts
    title: HTTP upload and download cancellation over a loopback connection
  - id: frames
    resource: ../../../../packages/atproto/src/internal/eventStream.ts
    title: Event stream framing with the SDK's CBOR codec
  - id: subscription-tests
    resource: ../../../../packages/atproto/test/XrpcSubscription.test.ts
    title: In-process WebSocket cancellation, framing, and cursor replay tests
  - id: relay-tests
    resource: ../../../../apps/relay/test/Relay.test.ts
    title: Relay recovery from inclusive and exclusive upstream cursors
  - id: event-stream
    resource: https://atproto.com/specs/event-stream
    title: AT Protocol WebSocket framing and cursor rules
  - id: tests
    resource: ../../../../packages/atproto/test/XrpcClient.test.ts
    title: AppView and PDS destinations, response failures, and schema scopes
  - id: usage
    resource: ../../../../packages/atproto/README.md
    title: Package usage and compiled example
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: AT Protocol XRPC specification
---

# First end-to-end Effect XRPC slice

The first package slice uses a JSON query and a JSON-input procedure whose success returns `void`. Both use the same descriptors on the client and server. The Notes fixture exercises the public API against a single in-memory store. `createNote` writes a note and `listNotes` reads it back. The fixture lives in the package tests.[^descriptors][^integration]

## Package boundary

`Xrpc.query` and `Xrpc.procedure` preserve the literal NSID and its concrete schemas. Use `Xrpc.json` or `Xrpc.bytes` to describe either body. On the server, group descriptors with `XrpcServer.group`. `XrpcServer.handlers` builds a checked chain of implementations, and `XrpcServer.layer` mounts those routes on Effect's `HttpRouter`. The application supplies the HTTP platform and handler dependencies. On the client, supply an Effect `HttpClient` to `XrpcClient.layer` and pass the origin to `XrpcClient.query` or `XrpcClient.procedure`.[^client][^descriptors][^server][^usage]

The [XRPC design](xrpc-api-design.md#shared-descriptors-and-explicit-destinations) also supports a fixed destination. The session tests pass `XrpcClient.fromSession` a verified origin and a transport. They check that a caller cannot redirect the write by supplying a different origin and that the transport receives a single encoded request. The type checks exclude byte bodies and subscriptions from `XrpcClient.SessionClient`.[^tests][^client]

This slice uses Effect HTTP directly. XRPC owns the URL and JSON codecs, status checks, and error envelope. The client observes a status and its envelope, so it can narrow a declared error by code and preserve an unknown code separately. The server fixture binds `NoteAlreadyExists` to 409 and returns an empty HTTP 200 when creation succeeds.[^client][^server][^wire][^integration][^xrpc]

## How the slice verifies the wire

The package tests supply an in-process Effect Web handler to `FetchHttpClient.Fetch`. The typed client makes real Web requests against the actual router. Hand-built Web requests independently verify server behavior. The harness disposes of the handler when its scope closes.[^integration]

The tests check that the typed query emits its default and repeated keys, raw requests exercise omitted and invalid URL parameters before a handler runs, and the duplicate write returns the exact XRPC envelope. The typed client separately classifies the same failure as a declared remote error. Run the package tests with `bun run --cwd packages/atproto test`. The compiled example is `bun run --cwd packages/atproto example`.[^integration][^usage]

## Protected unary requests

To protect a write, use `group.requireAccount(endpoint)` and supply `XrpcServer.AccountVerifier` when mounting the resulting group. The verifier supplies the account identity, granted scope strings, and next nonce or a typed rejection. The middleware provides `XrpcServer.CurrentAccount` for the active request and renders challenges before the route reads its body. It adds nonce headers to the final HTTP response after a successful verification.[^account-middleware][^server]

The in-process tests use a deterministic verifier. They check that an early challenge leaves the malformed body unread and skips the handler, overlapping requests keep distinct accounts and nonces, and success, declared errors, and validation errors carry the nonce. The type check rejects a public handler that needs `XrpcServer.CurrentAccount` even when a sibling route requires an account.[^auth-tests]

## Streaming HTTP bodies

`Xrpc.bytes` describes an exact media type or a wildcard. The same descriptor checks the outgoing body and the incoming `Content-Type`. Handlers receive uploaded byte streams with the concrete type. Client downloads open inside a caller-provided `Scope`, return metadata before the caller reads, and expose a one-shot body. A child scope keeps each download attempt alive and closes it when its body stops, even if the caller's scope stays open.[^bodies][^client][^server]

The in-process Web handler serves streamed bodies from typed handlers. The tests verify that invalid uploads return 415 without reading the body, and that protected downloads can use `XrpcServer.CurrentAccount` while sending chunks. Taking one chunk or leaving the owning scope with an unread download releases server request resources. A controlled Fetch transport checks that client opening validates headers before pulling, a failed open aborts immediately, and a pending reader or upload releases on interruption. An early HTTP 413 also releases an unfinished upload.[^streaming-tests]

The loopback test uploads bytes to a local HTTP server and reads them back from an open response. It checks that the server stream is still active when the client opens the download and that the server releases it when the reader stops. Run it with `bun run --cwd packages/atproto test:integration`.[^loopback]

## WebSocket subscriptions

`Xrpc.subscription` preserves one payload schema per wire tag. `XrpcClient.subscribe` returns a typed `Stream` of `{ _tag, payload }` and opens one socket per run. The SDK's local CBOR codec reads and writes the header and payload maps in each binary message. The SDK limits each message it encodes or decodes to 8 MiB and requests a 16 MiB byte high-water mark from Effect's reader. A runtime's transport limit controls allocation before the decoder sees the message.[^client][^descriptors][^frames][^event-stream]

The SDK tests supply a WebSocket constructor on the client and a socket at the server upgrade boundary. They check cleanup after `take`, interruption during handshake or read, and release of a waiting server handler when its peer disconnects. The client forwards the supplied cursor, delivers a replayed boundary event and reports closure without reconnecting.[^subscription-tests]

The Relay owns reconnection and deduplication. Its integration tests resume from the saved sequence after a transient upstream error. They verify that the Relay publishes each commit once whether the source replays the boundary event or starts with the next event.[^relay-tests]

The deployed app chooses its client WebSocket constructor and upgrade-capable server runtime. The server binding supports public subscriptions. [Authenticated upgrades](oauth-client-api-design.md#deferred-authenticated-subscriptions) are deferred. The [first two-PDS slice](../two-pds-proof-of-concept.md#first-implementation-slice) uses protected unary writes and public streams.[^server]

[^client]: Public client service, request encoding, response decoding, and typed failures.

[^descriptors]: Schema-preserving descriptors shared by the client and server.

[^server]: Checked bindings, route assembly, and transport response mapping.

[^wire]: Query parameter defaults, field cardinality, safe integers, and empty-array rejection.

[^integration]: In-process Notes service and independent wire assertions.

[^account-middleware]: Verifier service, request-local account, and response mapping.

[^auth-tests]: Raw HTTP challenge, concurrency, and response header assertions.

[^bodies]: Public constructors and byte-body metadata.

[^streaming-tests]: Web handler integration and controlled Fetch lifecycle assertions.

[^loopback]: Stream lifetime before and after the reader stops over HTTP.

[^frames]: Local CBOR framing and the per-message size limit.

[^subscription-tests]: In-process tests for WebSocket lifecycle, typed messages, terminal errors, and replay.

[^relay-tests]: Relay reconnects and publishes each verified commit once under both cursor policies.

[^event-stream]: Binary frame format and source-scoped sequence rules.

[^tests]: Caller tests for routing, response metadata, and schema requirements.

[^usage]: Public examples and package verification commands.

[^xrpc]: [AT Protocol XRPC specification](https://atproto.com/specs/xrpc).
