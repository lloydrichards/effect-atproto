---
"@effect-atproto/core": minor
---

**Breaking changes.** Provide `XrpcClient.Client.layer` for HTTP calls. Use `XrpcClient.Client` for the service requirement and `XrpcClient.Client["Service"]` for a client value. Call `XrpcClient.subscribe` directly with a WebSocket constructor.

Select a complete XRPC descriptor or use one schema that accepts all alternatives. Server handlers can use `XrpcServer.Request` and `XrpcServer.Handler`. The router supplies the matched route on each request.

Build custom collections with `Lexicon.collection(nsid, { key, record })`. Use a required record codec, placing optional fields inside the record. For alternatives, use `Schema.Union` or select one complete descriptor. Bound endpoints enforce the collection key and wire tag. Create and update receipts in `Repo.applyWrites` now carry an `AtUri.Record`. `Repo.streamRecords` preserves parameter encoding services. Build record addresses with `AtUri.record` and parse them with `AtUri.RecordPartsFromString`. Low-level descriptors require validated `Syntax.Cid` and `Syntax.Tid` values. Use `Tid.Order` for ordering and `LexCbor.CidLinkEquivalence` for native links across libraries.

Use `Identity.resolveHandleQuery` for the provider query and `Resolver.resolveHandle` for a verified lookup.

Match identity failures on `error.reason._tag`. A rejected HTTP status is available on the corresponding reason even when the HTTP client filters responses.
