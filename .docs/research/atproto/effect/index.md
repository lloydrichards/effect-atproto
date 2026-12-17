# Effect protocol precedents

`@repo/atproto` pins Effect **4.2.0** in its peer and development dependencies. These notes use the tag `effect@4.2.0` at [`b16fde2`](https://github.com/Effect-TS/effect/commit/b16fde22dd9ade441a56c0b05006b171cf3a31a8). Start local lookups in `.references/effect/LLMS.md` using the project guide at `.docs/agents/effect-guidance.md`.

- [GraphQL codegen and runtime](graphql-codegen.md) follows an external IDL through generated Effect Schemas, a typed client, transport, middleware, and tests.
- [Protobuf and OTLP](protobuf-otlp.md) traces descriptor resolution, byte codecs, and an interoperable HTTP export layer.
- [XRPC client options](xrpc-client.md) records a side-by-side replay of identical Lexicon fixtures through direct `HttpClient` and generated `HttpApiClient` methods.
- [Streaming XRPC](xrpc-streaming.md) records wildcard and fixed media types, upload abort, and download cleanup on the same two paths.
- [XRPC session routing and replay](xrpc-oauth-replay.md) records PDS and token-endpoint routing, refresh coordination, and fresh-body retry behavior.
- [XRPC nonce challenges and interrupted token rotation](xrpc-oauth-resilience.md) records per-server nonce retry, cancellation during refresh, and persistence failures.
- [Streams and resources](streams-and-resources.md) covers pagination, firehose framing, cursor policy, connection lifetimes, and platform differences.
