---
effect-atproto: minor
---

Use `Sessions` from `effect-atproto/oauth` to begin login, complete a callback, restore a bound account and sign out. Provide the Layer from `effect-atproto/oauth/browser` or `effect-atproto/oauth/node` with the corresponding optional OAuth SDK peer. Node applications supply a protected fetch transport and a `Store` Layer.

For an existing official session, import `* as OAuth` from `effect-atproto/oauth` and replace `XrpcClient.fromOAuthSession` with `OAuth.fromSession`. The bound account is now `OAuth.Account<E>`. Handle `OAuthSessionError` at binding and `OAuthSendError` on send.

Choose a service proxy and labelers per authenticated XRPC call while keeping the request on the account’s PDS.

```ts
const profile = account.client.query(getProfile, {
  params: { actor: account.did },
  routing: {
    proxy: { did: "did:web:api.bsky.app", service: "bsky_appview" },
    labelers: [{ did: "did:web:mod.example.com", redact: true }],
  },
});
```
