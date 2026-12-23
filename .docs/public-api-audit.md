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

Removing the five aliases alone also broke inferred types for queries, bodies and CID links. Explicit subpaths let the compiler name these types while keeping helpers private.

Effect 4.2.1's [HTTP client](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http/HttpClient.ts#L93-L110) uses public request types. Its [RPC client](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/rpc/RpcClient.ts#L90-L139) exports generic options and result helpers. The SDK keeps those details private. The methods on an acquired client use indexed access for the options, results, errors and services derived from each descriptor. This lets TypeScript emit all five extracted methods without importing `XrpcTypes`. The service requirements come directly from the codecs so an acquired method can still require `XrpcClient.Client` for a decoder.

Run `bun run --cwd packages/atproto pack:check` to repeat the [consumer checks](../packages/atproto/scripts/check-package.sh). They install the archive, check the exact root and subpath exports, emit library declarations and compile a downstream importer. The cases include inferred aliases of every runtime export, protected routes, snapshot write methods, collection pagination, subscriptions and streaming blobs. The browser test checks that importing `Syntax.Handle` from the root leaves the XRPC transports and signed repository implementation out of the bundle.

### What a downstream library publishes

TypeScript expands the generic function when a library returns `client.query` from a function. In `40955bdb` that expansion included byte upload options for GET requests and subscriptions. Separating the call signatures lets TypeScript omit those branches. A procedure still infers the services required by its upload stream.

The table measures the five exports in the packed consumer's `methods.mts`, using strict NodeNext declaration emit with TypeScript 7.1.2. Each row includes the trailing newline. The total includes the shared 50-byte import. TypeScript 6.0.3 produced the same new sizes.

| Extracted method         | Before (bytes) | After (bytes) | Annotated (bytes) |
| ------------------------ | -------------: | ------------: | ----------------: |
| Client query             |          5,918 |         1,389 |                90 |
| Client procedure         |          5,956 |         2,948 |                98 |
| Client subscribe         |          5,664 |         1,423 |                98 |
| Session query            |          6,154 |         1,627 |               111 |
| Session procedure        |          6,281 |         3,271 |               119 |
| **Complete declaration** |     **30,023** |    **10,708** |           **566** |

If a library publishes a generic method, a return annotation gives downstream editors a short, stable reference.

```ts
import type { XrpcClient } from "effect-atproto";

export const getQuery = (
  client: XrpcClient.Client,
): XrpcClient.Client["query"] => client.query;
```

An ordinary wrapper that calls a specific descriptor already infers a small declaration. A wrapper around `Identity.resolveHandle` emitted this 230-byte declaration in both versions.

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
