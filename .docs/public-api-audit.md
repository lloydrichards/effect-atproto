# Public API decisions for effect-atproto

The [SDK guide](../packages/effect-atproto/GUIDE.md) covers usage. This audit records why the SDK separates its modules and how those choices affect libraries that publish inferred TypeScript declarations.

See the [0.3.0 review](public-api-review-0.3.0.md) for the subsequent changes to the client, collections and failure types.

## Module boundaries

The [root](../packages/core/src/index.ts) exports ES module namespaces. Each has a matching [package subpath](../packages/effect-atproto/package.json). Without public paths for procedures and subscriptions, TypeScript failed to emit declarations for aliases of `Repo.applyWrites`, `Repo.deleteRecord` and `Sync.subscribeRepos` (TS2883).

- `Xrpc` owns descriptors and body constructors so defining an endpoint requires no transport. Following Effect's [HTTP client accessors](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http/HttpClient.ts#L170-L202), `XrpcClient.query` and `XrpcClient.procedure` add the client service requirement at the call site. `XrpcClient.subscribe` takes its transport directly from `Socket.WebSocketConstructor`.
- `Lexicon.collection` works independently of `Repo.endpoints`. The [demo post](../packages/domain/src/Post.ts) needs only the schema. Generated collections can import `Lexicon` without a dependency cycle through `Repo` and the [generated registry](../packages/core/src/internal/RepoLexicons.ts).
- `Lexicon` validates JSON, where a link uses a `$link` wrapper. `LexCbor` handles native CID links.
- `Syntax` validates identifiers, including TIDs. `Tid` parses components and generates monotonic sequences. `Identity` separates provider lookup from verification against a DID document.
- `XrpcServer.layer` checks handlers and mounts routes together. This keeps the handler registry private. The [server tests](../packages/core/test/XrpcServer.test.ts) check that protected groups require a verifier and reject substitute descriptors with the same NSID.
- `Car` lets the [AppView](../apps/appview/src/Projection.ts) read blocks independently of signature verification. Only `SignedRepo.Repository.layer` loads the optional repository backend.

## Portable declarations

[Named client methods](../packages/core/src/XrpcClient.ts) follow Effect's [HttpApiClient.Client.Method](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http-api/HttpApiClient.ts#L290-L325). Separate session signatures preserve the fixed origin and buffered body restrictions.

Naming a generic call result made TypeScript expand the entire schema for a concrete handle lookup. Referencing private helpers directly caused TS2883 in generic wrappers. [XrpcTypes](../packages/core/src/XrpcTypes.ts) uses indexed access on each operation's options and result instead. The result preserves the codec's service requirements even when the caller already holds a client.

`Lexicon.Collection`, `Lexicon.TypedObject`, `Repo.Endpoints` and `Repo.Endpoint` keep collection types short in server groups. A union of operations narrows by `_tag`. Binding a union of collections could pair one NSID with another record, so `Repo.endpoints` requires a single definition.

`SignedRepo.RecordValue` gives the recursive union a public name. Without it, TypeScript emitted `any` for nested array elements and downstream code could pass a function as a field. Resolver results retain `Identity.DidDocument`, while a direct schema decoder still emits the structural type.

## Declaration size baselines

The audit measured raw declaration output in strict NodeNext mode, including imports and trailing newlines. TypeScript 7.1.2 and 6.0.3 produced the same sizes for the five extracted client methods. Separating their signatures removed upload options from queries and subscriptions. Naming the methods reduced the file from 88 lines to six, including a 50-byte import. A separate `Identity.resolveHandle` wrapper measured 230 bytes.

| Method            | Original (`40955bdb`) | Separate signatures (`8f7df0e0`) | Named methods |
| ----------------- | --------------------: | -------------------------------: | ------------: |
| Client query      |                 5,918 |                            1,389 |            80 |
| Client procedure  |                 5,956 |                            2,948 |            88 |
| Client subscribe  |                 5,664 |                            1,423 |            88 |
| Session query     |                 6,154 |                            1,627 |           101 |
| Session procedure |                 6,281 |                            3,271 |           109 |
| Total bytes       |                30,023 |                           10,708 |           516 |

The profile library exported get, put and list descriptors, a group protecting writes, a stream and a lookup. Its record required a string `displayName`. The first four rows compare with `e1ea11ac`. The remaining rows measure the fixes in `7711135f`.

| Library exports                                  | TypeScript |                   Before |                  After |
| ------------------------------------------------ | ---------- | -----------------------: | ---------------------: |
| Profile library                                  | 7.1.2      | 12,223 bytes (217 lines) | 1,533 bytes (30 lines) |
| Profile library                                  | 6.0.3      |  9,296 bytes (167 lines) | 1,831 bytes (34 lines) |
| Ten function aliases using `typeof`              | Both       |   8,051 bytes (94 lines) |   570 bytes (11 lines) |
| Generic `XrpcServer.RequireAccount` method       | Both       |                   TS2883 |    159 bytes (2 lines) |
| Field lookup and `Object.values`                 | 7.1.2      |                837 bytes |              255 bytes |
| Field lookup and `Object.values`                 | 6.0.3      |              3,937 bytes |              255 bytes |
| Group with a protected query and procedure       | Both       |     998 bytes (31 lines) |   769 bytes (19 lines) |
| DID resolver, document lookup and schema decoder | Both       |   1,478 bytes (32 lines) |   820 bytes (14 lines) |

## Consumer checks

From the workspace root, `bun run --cwd packages/effect-atproto pack:check` installs the combined SDK archive, checks root and subpath exports, and compiles a library and its downstream consumer with both compilers. The [script](../packages/effect-atproto/scripts/check-package.sh) checks inferred names and invalid calls. The byte counts above are historical measurements. A separate browser build checks that importing `Syntax.Handle` excludes both XRPC transports and the signed repository implementation.
