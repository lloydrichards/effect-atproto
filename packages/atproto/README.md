# effect-atproto

Define an AT Protocol endpoint once with Effect Schema and share it between TypeScript clients and servers. Use the built-in APIs to read records, publish edits and follow repository events.

## Install

Use Node.js 24 or later with ES modules and Effect 4.2.0.

**From a checkout**, run these commands at the repository root with Bun 1.4.2. Stay in `packages/atproto` for the example.

```sh
bun install --frozen-lockfile
cd packages/atproto
bun run build
```

**From npm**, install both packages after the [0.1.0 release](https://github.com/lloydrichards/proj_effect-atproto/issues/25).

```sh
npm install effect-atproto@0.1.0 \
  effect@4.2.0
```

## Read a public profile

Save this as `profile.mts`. It asks the Bluesky AppView for a public profile without signing in.

```ts
import { Console, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Xrpc, XrpcBody, XrpcClient } from "effect-atproto";

const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Schema.String }),
  output: XrpcBody.json(
    Schema.Struct({ did: Schema.String, handle: Schema.String }),
  ),
});

const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

const program = Effect.gen(function* () {
  const client = yield* XrpcClient;
  const profile = yield* client.query(getProfile, {
    origin: "https://public.api.bsky.app",
    params: { actor: "bsky.app" },
  });
  yield* Console.log(profile.handle, profile.did);
});

await Effect.runPromise(program.pipe(Effect.provide(layer)));
```

Run `node profile.mts`. You’ll see `bsky.app` followed by the account’s decentralized identifier (DID).

## Choose an API

| Task                                                                                                                                                          | Start with            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| [Read or edit records](https://github.com/lloydrichards/proj_effect-atproto/blob/main/packages/atproto/GUIDE.md#define-a-collection)                          | `Repo.collection`     |
| [Follow events](https://github.com/lloydrichards/proj_effect-atproto/blob/main/packages/atproto/GUIDE.md#subscribe-to-repository-events-and-fetch-a-snapshot) | `Sync.subscribeRepos` |
| [Verify snapshots](https://github.com/lloydrichards/proj_effect-atproto/blob/main/packages/atproto/GUIDE.md#work-with-signed-repository-snapshots)            | `SignedRepo`          |
| [Serve an endpoint](https://github.com/lloydrichards/proj_effect-atproto/blob/main/packages/atproto/GUIDE.md#serve-a-group)                                   | `XrpcServer.handlers` |

Install `@atproto/repo@0.12.2` only if you provide `SignedRepo.Repository.layer`. Browser clients can use XRPC and record APIs without it. Your application manages OAuth sessions, reconnections and durable checkpoints.

[SDK guide](https://github.com/lloydrichards/proj_effect-atproto/blob/main/packages/atproto/GUIDE.md) · [Live demo](https://atproto.lloydrichards.dev/) · [MIT license](https://github.com/lloydrichards/proj_effect-atproto/blob/main/packages/atproto/LICENSE)
