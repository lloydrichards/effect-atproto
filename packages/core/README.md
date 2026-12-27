# @effect-atproto/core

Define an AT Protocol endpoint once with Effect Schema and share it between TypeScript clients and servers. Use the built-in APIs to read records, publish edits and follow repository events.

[Tutorials and guides](https://effect-atproto.lloydrichards.dev/docs) · [API reference](https://effect-atproto.lloydrichards.dev/docs/reference)

## Install

Use Node.js 24 or later with ES modules. To run the example from a checkout, start at the repository root with Bun 1.5.0.

```sh
bun install --frozen-lockfile
cd packages/core
bun run build
```

For a published release, install core and its Effect peer in your project.

```sh
npm install --save-exact @effect-atproto/core effect@4.2.1
```

## Read a public profile

Save this as `profile.mts`. It asks the Bluesky AppView for a public profile without signing in.

```ts
import { Console, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { Xrpc, XrpcClient } from "@effect-atproto/core";

const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Schema.String }),
  output: Xrpc.json(
    Schema.Struct({ did: Schema.String, handle: Schema.String }),
  ),
});

const layer = XrpcClient.Client.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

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

## Next steps

Import modules from the package root or a subpath such as `@effect-atproto/core/Xrpc`. Use `XrpcClient.query` for a single request or `yield* XrpcClient.Client` to reuse the client across calls.

See the [SDK guide](GUIDE.md) to read records, follow repository events, or serve an endpoint. Install the optional `@atproto/repo` peer when you provide [`SignedRepo.Repository.layer`](GUIDE.md#work-with-signed-repository-snapshots).
