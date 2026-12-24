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
    resource: ../../../../packages/atproto/GUIDE.md#develop
    title: Package checks and compiled example
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: AT Protocol XRPC specification
---

# First end-to-end Effect XRPC slice

The [XRPC design](xrpc-api-design.md) defines how clients and servers share descriptors. The checks below distinguish behavior observed in process from behavior verified over a connection. Run the in-process tests with `bun run --cwd packages/atproto test`.[^usage]

## Package boundary

The Notes fixture shares one store and two descriptors. A JSON procedure writes a note and returns an empty HTTP 200. A query reads it back. A duplicate write returns HTTP 409 with `NoteAlreadyExists`. The client distinguishes a declared code from an unknown one.[^descriptors][^client][^server][^integration][^xrpc]

Session tests check that a caller cannot override the verified PDS origin. The transport receives one encoded request. Type checks exclude byte bodies and subscriptions from the bound client.[^tests]

## How the slice verifies the wire

The typed client sends Web requests through an in-process router via `FetchHttpClient.Fetch`. Tests inspect default and repeated query keys. Independent raw requests exercise omitted and invalid parameters before the handler runs and check the exact error envelope for a duplicate write. Closing the scope disposes of the handler.[^wire][^integration]

## Protected unary requests

A deterministic verifier can challenge a request before anyone reads its malformed body. The handler never runs. Overlapping requests keep separate accounts, scopes and nonces. After verification, success, declared errors and validation failures carry the nonce. A public handler that requires `XrpcServer.CurrentAccount` fails type checking even if a sibling route requires an account.[^account-middleware][^auth-tests]

## Streaming HTTP bodies

The byte descriptor checks exact or wildcard media types. An invalid upload returns HTTP 415 without reading the request. A protected download retains its account while sending chunks.[^bodies][^streaming-tests]

Controlled Fetch tests check headers before pulling any bytes. A failed open aborts immediately. Interrupting a pending read or upload releases the attempt, as does an early HTTP 413 for an unfinished upload. Taking one chunk releases the download even while its parent scope stays open. Leaving the scope releases an unread body.[^client][^streaming-tests]

The loopback test uploads bytes over HTTP, opens the response while the server stream is active and checks that the server releases it when the reader stops. Run `bun run --cwd packages/atproto test:integration`.[^loopback]

## WebSocket subscriptions

Each run opens one socket. The codec checks the CBOR header and payload and limits each encoded or decoded message to 8 MiB. The reader requests a 16 MiB high-water mark. Allocation before decoding depends on the runtime transport.[^frames][^client][^event-stream]

Tests substitute the client constructor and the server socket at upgrade. They check cleanup after `take`, interruption during handshake or read, and peer disconnect. The SDK forwards the cursor, delivers a replayed boundary and reports closure without reconnecting. Server subscriptions are public. [Authenticated upgrades](oauth-client-api-design.md#deferred-authenticated-subscriptions) remain deferred.[^subscription-tests][^server]

The [mixed-server probe](../two-pds-proof-of-concept.md#mixed-server-replay) exercises real connections. The Relay reconnects and publishes each verified commit once whether the source repeats the saved event or starts with the next one.[^relay-tests]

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
