# effect-atproto

Define an AT Protocol endpoint once with Effect Schema and share it between TypeScript clients and servers. Use the built-in APIs to read records, publish edits and follow repository events.

[Tutorials and guides](https://effect-atproto.lloydrichards.dev/docs) · [API reference](https://effect-atproto.lloydrichards.dev/docs/reference)

## Install

Use Node.js 24 or later with ES modules. The package includes the protocol modules, OAuth sessions and the Bluesky APIs.

```sh
npm install --save-exact effect-atproto effect@4.2.1
```

## Read a public profile

Save this as `profile.mts`. It asks the Bluesky AppView for a public profile without signing in.

```ts
import { Console, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { XrpcClient } from "effect-atproto";
import { Profile } from "effect-atproto/bsky";

const layer = XrpcClient.Client.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

const profile = Profile.get({
  actor: "bsky.app",
  origin: "https://public.api.bsky.app",
});

await Effect.runPromise(
  profile.pipe(
    Effect.tap(({ handle, did }) => Console.log(handle, did)),
    Effect.provide(layer),
  ),
);
```

Run `node profile.mts`. You’ll see `bsky.app` followed by the account’s decentralized identifier (DID).

## Next steps

Use [`effect-atproto/oauth`](GUIDE.md#send-authenticated-requests) for sessions. Install the optional OAuth client for your platform and provide the Layer from `effect-atproto/oauth/browser` or `effect-atproto/oauth/node`.

Use [`effect-atproto/lexicon-generator`](GUIDE.md#generate-a-collection) in a build script to turn local Lexicon JSON into TypeScript collections and XRPC descriptors.

Import protocol modules from the root or a subpath such as `effect-atproto/Xrpc`. Import `Post` and `Profile` from `effect-atproto/bsky` or load an individual module such as `effect-atproto/bsky/Post`. Use `XrpcClient.query` for a single request or `yield* XrpcClient.Client` to reuse the client across calls.

See the [SDK guide](GUIDE.md) to read records, follow repository events, or serve an endpoint. Install the optional `@atproto/repo` peer when you provide [`SignedRepo.Repository.layer`](GUIDE.md#work-with-signed-repository-snapshots).
