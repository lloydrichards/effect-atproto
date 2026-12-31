# effect-atproto/bsky

Look up a public Bluesky profile or publish a plain-text post using your application's XRPC client and Effect runtime. [Install effect-atproto](../effect-atproto/README.md#install) once to use both entry points.

## Read a profile

Pass a handle or DID and the AppView origin. Public profiles require no login.

```ts
import { Profile } from "effect-atproto/bsky";
import { XrpcClient } from "effect-atproto";
import { Console, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

const publicClient = XrpcClient.Client.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

const profile = Profile.get({
  origin: "https://public.api.bsky.app",
  actor: "bsky.app",
}).pipe(Effect.provide(publicClient));

await Effect.runPromise(profile.pipe(Effect.tap(Console.log)));
```

`Profile.View` keeps the required DID and handle, plus the display name and description when present. It drops viewer state and other fields. A DID lookup fails with `XrpcResponseError` if the AppView returns a different DID. A handle lookup relies on the AppView's resolution.

## Create a post

For a bound OAuth account, use `Post.createWithSession`. It takes the DID and client from the account. Your application selects the grant. The session Layer owns refresh.

```ts
import { Post } from "effect-atproto/bsky";
import { Sessions, type SessionId } from "effect-atproto/oauth";
import { Effect } from "effect";

export const publish = (id: SessionId) =>
  Effect.gen(function* () {
    const sessions = yield* Sessions;
    const account = yield* sessions.restore(id);
    return yield* Post.createWithSession(account, {
      text: "Hello from Effect!",
    });
  });
```

For an HTTP transport that authenticates requests to the author's PDS, provide the client to `Post.create`. Use the account DID for `repo` and the PDS origin for `origin`.

```ts
import { Post } from "effect-atproto/bsky";
import { type Syntax, XrpcClient } from "effect-atproto";
import { Effect } from "effect";

declare const authenticated: XrpcClient.Client["Service"];

export const publish = (origin: string, repo: Syntax.Did) =>
  Post.create({ origin, repo, text: "Hello from Effect!" }).pipe(
    Effect.provideService(XrpcClient.Client, authenticated),
  );
```

`Post.Text` accepts nonempty text up to 300 graphemes and 3,000 UTF-8 bytes. The Effect clock supplies `createdAt` by default. The PDS assigns the record key. Both operations return a `Post.Receipt` with `uri`, `cid`, `rkey` and the submitted `createdAt`. Read the post back with `Repo.getRecord(Post.PlainTextRecord)`. This schema excludes posts with empty text. If the response is lost or invalid, check the repository before retrying to avoid duplicate posts.

See the [Bluesky bot](../../examples/bluesky-bot/README.md) for a complete example with app-password login and record verification.
