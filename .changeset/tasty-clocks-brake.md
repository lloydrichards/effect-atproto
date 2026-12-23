---
effect-atproto: minor
---

Import the SDK's twelve modules from `effect-atproto` or their individual subpaths. This breaking beta release gives TypeScript portable names for inferred queries, procedures, subscriptions, CID links and byte streams.

- Use `Xrpc.json` and `Xrpc.bytes` for bodies. Import types through their modules, such as `Xrpc.Query`, `Xrpc.ByteBody` and `LexCbor.CidLink`.
- Call `XrpcClient.query`, `procedure` or `subscribe`, or acquire the service with `yield* XrpcClient.Client`. Use `XrpcClient.fromSession` for authenticated requests. Catch `XrpcSessionTransportError` directly on session calls. Pass only operation options when creating descriptors, as spreading a complete descriptor supplies a conflicting identity.
- Pass individual client methods to helpers using `XrpcClient.Query`, `XrpcClient.Procedure`, `XrpcClient.Subscribe`, `XrpcClient.SessionQuery` or `XrpcClient.SessionProcedure`. TypeScript now uses these names when a library exports an inferred method such as `const getQuery = (client: XrpcClient.Client) => client.query`.
- Replace `XrpcGroup.make` with `XrpcServer.group`. Register handlers with `XrpcServer.layer(group, builder => ...)`. Call `.requireAccount(endpoint)` on the group and provide `XrpcServer.AccountVerifier` directly. Read `XrpcServer.CurrentAccount` in a protected handler.
- Define a collection with `Lexicon.collection` and bind its operations with `Repo.endpoints`. Set `key: "tid"` or `key: "any"` for generated keys. Supplying a key schema requires an explicit record key on create. Use `Lexicon.JsonValue`, `Lexicon.JsonObject` and `Syntax.Tid` for the corresponding schemas and types.
- Use `Lexicon.TypedObject` and `Lexicon.Collection` for schema and collection definitions. For a collection named `posts`, `Repo.Endpoints<typeof posts>` describes all five operations and `Repo.Endpoint<typeof posts, "getRecord">` selects one. Libraries can also export a group's `requireAccount` method as `XrpcServer.RequireAccount<typeof group>` without leaking private types.
- TypeScript now emits short `typeof` references when a library aliases the four record factories, the five XRPC constructors or `XrpcServer.error`.
- Pass a list descriptor to `Repo.streamRecords`, such as `Repo.endpoints(profile).listRecords` for collection-specific checks. Validate native record values with `SignedRepo.RecordInput` before staging a write.
