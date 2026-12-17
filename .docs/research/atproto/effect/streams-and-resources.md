---
type: Implementation
title: Effect streams and scoped protocol resources
description: Pull-based query pagination and scoped WebSocket subscriptions need different policies for cursors, buffering, and reconnection.
tags:
  - effect
  - stream
  - sync
sources:
  - id: sockets
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/socket/Socket.ts
    title: Effect 4.2.0 Socket implementation
  - id: socket-tests
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/test/socket/Socket.test.ts
    title: Effect 4.2.0 Socket tests
  - id: paginate
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/03_stream/10_creating-streams.ts
    title: Effect stream sources and pagination examples
  - id: resources
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/01_effect/05_resources/10_acquire-release.ts
    title: Effect scoped resource example
  - id: event-stream
    resource: https://atproto.com/specs/event-stream
    title: AT Protocol event stream specification
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: AT Protocol XRPC specification
---

# Effect streams and scoped protocol resources

**Query pagination.** Expose the single-page [XRPC operation](xrpc-client.md). A helper can drive it with `Stream.paginate`: send the first request without a cursor, hold the inputs fixed, and fetch the next page when downstream pulls a response with a continuation cursor. Keep endpoint-specific behavior for an empty page with a cursor or a repeated cursor explicit. The XRPC spec leaves these edge cases open.[^xrpc][^paginate]

**Live subscriptions.** The base event protocol sends two concatenated DRISL-CBOR objects (header and body) in each binary WebSocket message. Decode at the message boundary, interpret the header's operation and message type, then decode the corresponding Lexicon payload. Keep frame decoding and any later verification of repository blocks as separate operations. Expose socket failures, invalid data, and protocol-provided error frames as distinguishable reasons.[^event-stream]

**Resource ownership.** `effect/socket` provides a `WebSocketConstructor` service and `Socket.makeWebSocket` for scoped reader acquisition. Each element of a pulled batch represents one socket frame. `Scope` and `Effect.acquireRelease` provide a lifecycle for closing the connection on interruption or early consumer termination. Node and Bun can supply handshake headers with a compatible constructor. The browser global WebSocket constructor supports subprotocols and has no arbitrary-header option.[^sockets][^resources]

[Streaming XRPC](xrpc-streaming.md) examines the HTTP request scope and what happens when a client stops reading a blob or abandons a response.

**Backpressure.** Effect 4.2.0 can pause a socket that exposes `pause`/`resume`. Without that ability, a client can set a socket high-water mark to fail on overflow. The socket buffer can temporarily include one additional frame. Test the maximum message size separately and prefer a bounded failure or explicit gap policy for durable consumers. Silently dropping events breaks checkpoint-based catch-up.[^sockets][^event-stream]

**Catch-up and retries.** For a sequence-bearing stream, cursor scope is the source hostname and endpoint NSID. Backfill can replay the supplied sequence inclusively, so cover that boundary event separately from a duplicate or out-of-order event inside a live connection. A stale cursor can expose a gap, and a future cursor is an error. A future adapter could expose these conditions to the consumer and advance a durable checkpoint only after its processing succeeds. Reconnect through a bounded schedule for recoverable failures and keep source changes and resync as explicit policies.[^event-stream]

Useful fixture cases are cancellation while waiting for a frame, partial consumption followed by cleanup, an inclusive reconnect boundary, stale and future cursors, an unknown message type, and overflow under a slow consumer. Start with a scripted frame source to isolate decoding and cursor behavior, then test the selected platform socket. Effect's socket suite already exercises resource and buffer behavior.[^socket-tests]

[^sockets]: [Effect 4.2.0 Socket implementation](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/socket/Socket.ts)

[^socket-tests]: [Effect 4.2.0 Socket tests](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/test/socket/Socket.test.ts)

[^paginate]: [Effect stream sources and pagination examples](https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/03_stream/10_creating-streams.ts)

[^resources]: [Effect scoped resource example](https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/01_effect/05_resources/10_acquire-release.ts)

[^event-stream]: [AT Protocol event stream specification](https://atproto.com/specs/event-stream)

[^xrpc]: [AT Protocol XRPC specification](https://atproto.com/specs/xrpc)
