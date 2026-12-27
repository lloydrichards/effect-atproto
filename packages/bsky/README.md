# @effect-atproto/bsky

Look up a public Bluesky profile or publish a plain-text post using your application's [core](../core/README.md) XRPC client and Effect runtime.

## Read a profile

Pass a handle or DID and the AppView origin. Public profiles require no login.

```ts
import { Profile } from "@effect-atproto/bsky";
import { XrpcClient } from "@effect-atproto/core";
import { Console, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

const publicClient = XrpcClient.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

const profile = Profile.get({
  origin: "https://public.api.bsky.app",
  actor: "bsky.app",
}).pipe(Effect.provide(publicClient));

await Effect.runPromise(profile.pipe(Effect.tap(Console.log)));
```

`Profile.View` keeps the required DID and handle, plus the display name and description when present. It drops viewer state and other fields.

## Create a post

Provide an `XrpcClient.Client` whose HTTP transport authenticates requests to the author's PDS. Your application handles sign-in and session refresh. Use the account DID for `repo` and the PDS origin for `origin`.

```ts
import { Post } from "@effect-atproto/bsky";
import { type Syntax, XrpcClient } from "@effect-atproto/core";
import { Effect } from "effect";

declare const authenticated: XrpcClient.Client;

export const publish = (origin: string, repo: Syntax.Did) =>
  Post.create({ origin, repo, text: "Hello from Effect!" }).pipe(
    Effect.provideService(XrpcClient.Client, authenticated),
  );
```

`Post.Text` accepts nonempty text up to 300 graphemes and 3,000 UTF-8 bytes. The Effect clock supplies `createdAt` by default. The PDS assigns the record key. On success you get the post's `uri` and `cid`. If the response is lost or invalid, check the repository before retrying to avoid duplicate posts.

See the [Bluesky bot](../../examples/bluesky-bot/README.md) for a complete example with app-password login and record verification.
