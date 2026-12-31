# effect-atproto/oauth

Use `Sessions` to start login, complete a callback, restore a bound account and sign out. Install [effect-atproto](../effect-atproto/README.md#install) and the optional peer for your platform.

```ts
import { Effect } from "effect";
import { Sessions, type SessionId } from "effect-atproto/oauth";
import { Post } from "effect-atproto/bsky";

export const publish = (id: SessionId, text: string) =>
  Sessions.use((sessions) => sessions.restore(id)).pipe(
    Effect.flatMap((account) => Post.createWithSession(account, { text })),
  );
```

Check ownership of the selected session ID before using it. A DID can have several grants. The application chooses the requested scopes and checks the granted scope before offering a write. Pass the original callback parameters to `completeLogin` so duplicate values can be rejected. Keep credentials, bindings and callback URLs out of logs.

## Browser

Install `@atproto/oauth-client-browser@0.6.2` and provide `layer(options)` from `effect-atproto/oauth/browser`. Pass the current window, client metadata, a handle resolver and a storage namespace. The Layer supplies `Sessions` and `BrowserSession`. Read the tab binding from `BrowserSession` for both login operations. The app chooses when to open the authorization URL and clear the callback fragment from browser history.

There is one selected grant and one outstanding attempt per tab. The selection is shared across tabs. The official SDK stores keys and credentials in IndexedDB by DID. The selection includes the proof key thumbprint so a new login for the same DID cannot silently replace an earlier grant. Use one registration per origin. Namespaces separate application selection keys only. Local sign-out clears the selection before attempting revocation. The SDK suppresses remote errors, so the result is `unconfirmed`. See [Statusphere](../../examples/statusphere/Browser.ts).

## Node

Install `@atproto/oauth-client-node@0.7.0`. Supply the registration, a protected fetch implementation and an application-owned store.

```ts
import { Layer } from "effect";
import * as NodeOAuth from "effect-atproto/oauth/node";

export const live = (
  options: NodeOAuth.Options,
  store: NodeOAuth.Store["Service"],
) =>
  NodeOAuth.layer(options).pipe(
    Layer.provide(Layer.succeed(NodeOAuth.Store, store)),
  );
```

Use a fetch implementation that blocks private destinations and redirects for untrusted input, such as `createSafeFetch()` from `@atproto-labs/fetch-node`. Dispose it after the Layer closes. The first registered redirect URI receives the callback. Bind each login to the initiating web session and supply the same redacted value on return.

- Encrypt and authenticate the attempt and credential at rest. Redaction protects display only. Expire attempts after five minutes and claim each state with one atomic delete.
- Decode rows with `NodeOAuth.Grant`. Preserve the immutable binding to client, issuer, DID, token endpoint and PDS. Compare phase and version atomically on every update, including local closure.
- A refresh claims a ready version before dispatch. A matching commit advances the version. If the response is lost, sign in again. A local lock coordinates one process. Provide a shared request lock when workers share grants.

The [SQLite fixture](../../test/reference-pds/oauth.ts) demonstrates the storage operations with disposable plaintext data and a loopback-only transport. The [lifecycle tests](../../test/reference-pds/README.md#check-the-oauth-session-lifecycle) exercise rotation, restart and sign-out.

## Existing transports

Use `XrpcClient.fromSession` for a custom signed transport, or provide `Sessions.layer` with a custom lifecycle adapter. Check the bound PDS origin and require proof of authorization at dispatch on every attempt. An official session can refresh inside `fetchHandler`, after you read its token metadata. If the audience changes, block the request and ask the user to sign in again.
