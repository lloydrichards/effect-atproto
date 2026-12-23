---
effect-atproto: minor
---

Import the SDK's twelve modules from `effect-atproto` or their individual subpaths. This breaking beta release gives TypeScript portable names for inferred queries, procedures, subscriptions, CID links and byte streams.

- Use `Xrpc.json` and `Xrpc.bytes` for bodies. Import types through their modules, such as `Xrpc.Query`, `Xrpc.ByteBody` and `LexCbor.CidLink`.
- Call `XrpcClient.query`, `procedure` or `subscribe`, or acquire the service with `yield* XrpcClient.Client`. Use `XrpcClient.fromSession` for authenticated requests. Client failures such as `XrpcClient.RemoteError` retain their existing tags.
- Replace `XrpcGroup.make` with `XrpcServer.group`. Call `.requireAccount(endpoint)` and provide `XrpcServer.AccountVerifier` directly. Read `XrpcServer.CurrentAccount` in a protected handler.
- Define a collection with `Lexicon.collection` and bind its operations with `Repo.endpoints`. Use `Lexicon.JsonValue`, `Lexicon.JsonObject` and `Syntax.Tid` for the corresponding schemas and types.
