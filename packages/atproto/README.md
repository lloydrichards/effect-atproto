# effect-atproto

Define an AT Protocol endpoint once with Effect Schema and share it between TypeScript clients and servers. Use the built-in APIs to read records, publish edits and follow repository events.

[Tutorials and guides](https://effect-atproto.lloydrichards.dev/docs) · [API reference](https://effect-atproto.lloydrichards.dev/docs/reference)

## Install

Use Node.js 24 or later with ES modules. These examples require the 0.2 SDK and Effect 4.2.1. If you use 0.1.1, see the [upgrade guide](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#upgrade-from-011) or the [0.1.1 examples](https://www.npmjs.com/package/effect-atproto/v/0.1.1).

**From npm**, install the SDK and its matching Effect peer in your project.

```sh
npm install --save-exact effect-atproto@0.2 effect@4.2.1
```

**From a checkout**, run these commands at the repository root with Bun 1.5.0. Stay in `packages/atproto` for the example.

```sh
bun install --frozen-lockfile
cd packages/atproto
bun run build
```

## Read a public profile

Save this as `profile.mts`. It asks the Bluesky AppView for a public profile without signing in.

```ts
import { Console, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Xrpc, XrpcClient } from "effect-atproto";

const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Schema.String }),
  output: Xrpc.json(
    Schema.Struct({ did: Schema.String, handle: Schema.String }),
  ),
});

const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

const program = Effect.gen(function* () {
  const profile = yield* XrpcClient.query(getProfile, {
    origin: "https://public.api.bsky.app",
    params: { actor: "bsky.app" },
  });
  yield* Console.log(profile.handle, profile.did);
});

await Effect.runPromise(program.pipe(Effect.provide(layer)));
```

Run `node profile.mts`. You’ll see `bsky.app` followed by the account’s decentralized identifier (DID).

## Imports

Each public module is available from the package root or its own subpath. For example, `import { Xrpc } from "effect-atproto"` and `import * as Xrpc from "effect-atproto/Xrpc"` refer to the same module. Use `XrpcClient.query` for a single request or `yield* XrpcClient.Client` to reuse the client across calls.

If a helper needs only the client's `query` method, pass `client.query` and type the parameter as `XrpcClient.Query`. A session supplies its own PDS origin, so its query method has the type `XrpcClient.SessionQuery`.

## Choose an API

| Task                                                                                                                                                                           | Start with                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| [Look up a handle and inspect collections](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#look-up-a-handle-and-describe-a-repository)     | `Identity.resolveHandle`, `Repo.describeRepo`                  |
| [Read or edit records](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#define-a-collection)                                                | `Repo.endpoints`                                               |
| [Inspect repository heads and hosting status](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#inspect-repository-heads-and-hosting-status) | `Sync.getLatestCommit`, `Sync.getRepoStatus`, `Sync.listRepos` |
| [Stream a public blob](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#stream-a-public-blob)                                               | `Sync.getBlob`                                                 |
| [Follow events](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#subscribe-to-repository-events-and-fetch-a-snapshot)                       | `Sync.subscribeRepos`                                          |
| [Verify snapshots](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#work-with-signed-repository-snapshots)                                  | `SignedRepo`                                                   |
| [Serve an endpoint](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#serve-a-group)                                                         | `XrpcServer.layer`                                             |

Only applications providing `SignedRepo.Repository.layer` need the optional repository peer. Install `@atproto/repo@0.13.0` for SDK 0.2. Browser clients can use XRPC and record APIs without it. Your application manages OAuth sessions, reconnections and durable checkpoints.

[SDK guide](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md) · [Live demo](https://atproto.lloydrichards.dev/) · [MIT license](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/LICENSE)
