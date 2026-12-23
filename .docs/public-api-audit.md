# Public API audit for effect-atproto

The [SDK entry point](../packages/atproto/src/index.ts) exposes twelve ES modules. Each has a matching [package subpath](../packages/atproto/package.json). For example, `import { Xrpc } from "effect-atproto"` and `import * as Xrpc from "effect-atproto/Xrpc"` return the same module.

At the start of the audit (`8ba4fb47`), the root had 36 TypeScript names and 27 runtime exports. The mix of modules, individual services and aliases made callers learn which parts of a single operation to import separately.

## Calling an endpoint

```ts
import { Schema } from "effect";
import { Xrpc, XrpcClient } from "effect-atproto";

const profile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Schema.String }),
  output: Xrpc.json(Schema.Struct({ handle: Schema.String })),
});

const read = (actor: string) =>
  XrpcClient.query(profile, {
    origin: "https://public.api.bsky.app",
    params: { actor },
  });
```

In the workspace audit, both app source files that imported the body constructors also imported `Xrpc`. A descriptor now needs only `Xrpc`. The client adds a service requirement at the call site, following Effect's [HttpClient accessors](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http/HttpClient.ts#L170-L202).

Use `XrpcClient.layer` to provide the service. Acquire it with `yield* XrpcClient.Client` when making several calls. A session client has a fixed origin and accepts JSON or empty bodies. Construct it with `XrpcClient.fromSession`. Catch `XrpcSessionTransportError` directly on a session call and inspect its `reason`. For example, a missing nonce has reason `"missing-nonce"`.

## Defining and serving records

```ts
import { Schema } from "effect";
import { Lexicon, Repo, XrpcServer } from "effect-atproto";

const profile = Lexicon.collection("app.bsky.actor.profile", {
  key: Schema.Literal("self"),
  fields: { displayName: Schema.optionalKey(Schema.String) },
});
const { getRecord, putRecord } = Repo.endpoints(profile);
const api = XrpcServer.group("profiles", getRecord, putRecord).requireAccount(
  putRecord,
);
```

The [demo post](../packages/domain/src/Post.ts) uses a record schema independently of repository operations. Keeping `Lexicon.collection` separate from `Repo.endpoints` also lets generated collections use Lexicon without importing Repo, which itself consumes the [generated registry](../packages/atproto/src/internal/RepoLexicons.ts).

All four application groups supplied their handlers immediately when mounting routes. `XrpcServer.layer(api, build)` checks the handler chain and mounts the group in one step. This also keeps the private handler registry out of downstream Layer types. Only protected groups need `XrpcServer.AccountVerifier`. Their handlers can read `XrpcServer.CurrentAccount`. The [server tests](../packages/atproto/test/XrpcServer.test.ts) check this boundary and reject a different descriptor with the same NSID.

## Other module boundaries

- `Syntax` validates identifiers, including `Syntax.Tid`. `Tid` parses components and generates monotonic sequences. A collection with `key: "tid"` or `key: "any"` permits key generation. A supplied schema requires an explicit key on create.
- `Lexicon` owns JSON validation, extensible records and unions. `LexCbor` handles binary encoding and native CID links. A JSON link has a different representation.
- `Identity` distinguishes a provider's handle lookup from verification against a DID document. `Sync` describes downloads, status and event subscriptions.
- `Car` supports block access independently of verification, as in the [AppView projection](../apps/appview/src/Projection.ts). `SignedRepo` owns repository operations and loads its optional backend on demand.

## What Effect does

Effect 4.2.1's [root](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/index.ts#L6-L57) uses 149 `export * as` declarations and six named function conveniences. The [RPC](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/rpc/index.ts) and [HTTP API](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http-api/index.ts) indexes separate clients, contracts and servers. RPC files range from 61 lines for `RpcClientError` to 1,977 for `RpcServer`. File length alone is a poor reason to split or merge.

Use `export * as Xrpc from "./Xrpc.js"` for the public module. This is an ES module namespace. Effect also uses [`declare namespace` in Schema](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Schema.ts#L922-L946) for associated types. No new TypeScript namespace blocks or nested objects such as `Xrpc.Client.Session` are needed here.

## Declaration portability

The audit used TypeScript 7.1.2 in strict NodeNext mode. A library with these inferred exports failed to emit declarations with TS2883 because the compiler could not name the procedure and subscription types through the old root.

```ts
import { Repo, Sync } from "effect-atproto";

export const writes = Repo.applyWrites;
export const del = Repo.deleteRecord;
export const events = Sync.subscribeRepos;
```

Removing the old root aliases also broke inferred types for queries, bodies and CID links. Explicit subpaths let the compiler name these types while keeping helpers private.

Effect 4.2.1 gives a generated client function a name in [HttpApiClient.Client.Method](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http-api/HttpApiClient.ts#L290-L325). The SDK follows this pattern with five callable types in [XrpcClient](../packages/atproto/src/XrpcClient.ts). An acquired client has `Query`, `Procedure` and `Subscribe`. A session client has `SessionQuery` and `SessionProcedure`. Separate session types keep the fixed origin and buffered body restrictions visible without a mode parameter.

Effect's [RPC client](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/rpc/RpcClient.ts#L90-L170) also exports generic options and result helpers. In a prototype, naming the result shortened declarations for generic wrappers but led TypeScript to print the entire endpoint schema for a concrete handle lookup. The SDK keeps those details private.

[XrpcTypes](../packages/atproto/src/XrpcTypes.ts) groups the options and result of each operation in one interface. Indexed access lets TypeScript inline the result when a library wraps a generic call. Referring directly to private helper types there caused TS2883 even with the named methods. The result includes services required by the codecs, so acquiring a client still leaves a decoder free to require `XrpcClient.Client` independently.

Run `bun run --cwd packages/atproto pack:check` to repeat the [consumer checks](../packages/atproto/scripts/check-package.sh). They install the archive, check the exact root and subpath exports, emit library declarations and compile a downstream importer. The cases include inferred aliases of every runtime export, protected routes, snapshot write methods, collection pagination, subscriptions and streaming blobs. The browser test checks that importing `Syntax.Handle` from the root leaves the XRPC transports and signed repository implementation out of the bundle.

### What a downstream library publishes

For a function that returns `client.query`, TypeScript now names the method without expanding the parameter and result types. The library can omit the return annotation.

```ts
import type { XrpcClient } from "effect-atproto";

export const getQuery = (client: XrpcClient.Client) => client.query;
```

The emitted declaration uses the callable type.

```ts
import type { XrpcClient } from "effect-atproto";

export declare const getQuery: (client: XrpcClient.Client) => XrpcClient.Query;
```

The packed consumer's `methods.mts` contains five such exports. In `40955bdb`, TypeScript expanded byte upload options even for GET requests and subscriptions. Separating the call signatures in `8f7df0e0` removed those branches. The named methods reduce the inferred declarations from 88 lines to six. TypeScript 7.1.2 and 6.0.3 produced the same new sizes in strict NodeNext mode. Each row includes the trailing newline. The total includes the shared 50-byte import.

| Extracted method         | `40955bdb` (bytes) | `8f7df0e0` (bytes) | Named methods (bytes) |
| ------------------------ | -----------------: | -----------------: | --------------------: |
| Client query             |              5,918 |              1,389 |                    80 |
| Client procedure         |              5,956 |              2,948 |                    88 |
| Client subscribe         |              5,664 |              1,423 |                    88 |
| Session query            |              6,154 |              1,627 |                   101 |
| Session procedure        |              6,281 |              3,271 |                   109 |
| **Complete declaration** |         **30,023** |         **10,708** |               **516** |

A wrapper around `Identity.resolveHandle` still emits this 230-byte declaration.

```ts
export declare const resolve: (
  client: XrpcClient.Client,
  origin: string,
  handle: Syntax.Handle,
) => import("effect/Effect").Effect<
  {
    readonly did: `did:${string}:${string}`;
  },
  XrpcClient.UnaryError<"HandleNotFound">,
  never
>;
```

### Collections and server groups

Five more public types bring the twelve modules from 115 to 120 exported names. The 76 runtime exports are unchanged. The [profile example](#defining-and-serving-records) needs no annotations to benefit.

- `Lexicon.Collection` names the definition and `Lexicon.TypedObject` names its record schema. Effect's [Schema.TaggedStruct](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Schema.ts#L6329-L6385) also names a schema constructor's result. `Repo.endpoints` still accepts structurally compatible definitions.
- `Repo.Endpoints` describes the set of five operations. `Repo.Endpoint` keeps an individual operation short when it appears in a server group. Effect's [RpcGroup.HandlersFrom and HandlerFrom](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/rpc/RpcGroup.ts#L196-L212) make the same distinction between a set and a member.
- `XrpcServer.RequireAccount` lets a library return a group's protection method. Previously the following export failed with TS2883 because TypeScript needed names from the private `XrpcTypes` module. Both compilers now infer `XrpcServer.RequireAccount<G>`.

```ts
import type { XrpcServer } from "effect-atproto";

export const requireAccount = <G extends XrpcServer.Group>(group: G) =>
  group.requireAccount;
```

Ten existing exports use function declarations so that a downstream alias like `export const get = Repo.getRecord` emits `typeof Repo.getRecord`. These are `Repo.getRecord`, `Repo.listRecords`, `Repo.createRecord`, `Repo.putRecord`, `Xrpc.query`, `Xrpc.procedure`, `Xrpc.subscription`, `Xrpc.bytes`, `Xrpc.json` and `XrpcServer.error`.

The audit compared raw declaration output in strict NodeNext mode, including imports and the trailing newline. The profile library required a string `displayName` and exported three descriptors (`getRecord`, `putRecord`, `listRecords`), a group protecting writes, a record stream and a lookup. The stream and lookup declarations stayed byte-for-byte identical.

| Library exports           | TypeScript |               `e1ea11ac` |                Updated |
| ------------------------- | ---------- | -----------------------: | ---------------------: |
| Profile library           | 7.1.2      | 12,223 bytes (217 lines) | 1,533 bytes (30 lines) |
| Profile library           | 6.0.3      |  9,296 bytes (167 lines) | 1,831 bytes (34 lines) |
| Ten function aliases      | Both       |   8,051 bytes (94 lines) |   570 bytes (11 lines) |
| Generic protection method | Both       |                   TS2883 |    159 bytes (2 lines) |

### Downstream type checks after review

The twelve modules now expose 121 names and 76 runtime exports. The only new name is `SignedRepo.RecordValue`. Without a name for the recursive union, TypeScript inserted `any` into the emitted array type. A second library could then pass a nested function as a field. The [packed consumer check](../packages/atproto/scripts/check-package.sh) compiles a library, then checks both valid and invalid calls against its emitted declarations with each compiler.

| Library exports                                  | TypeScript |          Before review |         After review |
| ------------------------------------------------ | ---------- | ---------------------: | -------------------: |
| Field lookup and `Object.values`                 | 7.1.2      |              837 bytes |            255 bytes |
| Field lookup and `Object.values`                 | 6.0.3      |            3,937 bytes |            255 bytes |
| Group with a protected query and procedure       | Both       |   998 bytes (31 lines) | 769 bytes (19 lines) |
| DID resolver, document lookup and schema decoder | Both       | 1,478 bytes (32 lines) | 820 bytes (14 lines) |

`Identity.DidDocument` extends the decoded schema type. Resolver results and identity lookups retain that name. A direct schema decoder still emits the structural type. Removing a redundant intersection from the server's registration check preserves named descriptors in protected groups.

The profile library, ten factories and generic protection getter retained the sizes above. `Repo.Endpoint<typeof profile, "getRecord" | "putRecord">` now narrows on `_tag`. Narrow a union of collection definitions **before** calling `Repo.endpoints` so a write cannot pair one collection's NSID with another's record.
