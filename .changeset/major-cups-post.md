---
"effect-atproto": minor
---

**Breaking changes to XRPC, identity and records.**

- **Clients.** Replace `XrpcClient.layer` with `XrpcClient.Client.layer`. Use `XrpcClient.Client` for the service requirement and `XrpcClient.Client["Service"]` for the client value. For subscriptions, call `XrpcClient.subscribe` directly and provide a WebSocket constructor.
- **Endpoints.** Choose between complete descriptors or use one schema for all alternatives. Subscription messages must encode as CBOR maps. The router supplies the matched route. Use `XrpcServer.Request` and `XrpcServer.Handler` to type handlers.
- **Identity.** The provider query moved from `Identity.resolveHandle` to `Identity.resolveHandleQuery`. For verified lookups, call `resolveHandle` on the `Identity.Resolver` service. Match failures on `error.reason._tag`, for example `"HandleNotFound"`. Rejected HTTP responses retain their status in `error.reason.status`.
- **Collections.** Pass either `fields` or a custom `record` codec to `Lexicon.collection`. Use required codecs for the key and record. Bound endpoints check the key and `$type`. `Repo.streamRecords` now tracks the services needed to encode parameters.
- **Identifiers.** Low-level endpoints now require validated `Syntax.Cid` and `Syntax.Tid` values. Create and update results from `Repo.applyWrites` now carry a URI of type `AtUri.Record`.
