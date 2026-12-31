---
effect-atproto: minor
---

Use `Sessions` from `effect-atproto/oauth` to begin login, complete a callback, restore a bound account and sign out. Provide the Layer from `effect-atproto/oauth/browser` or `effect-atproto/oauth/node` with the corresponding optional OAuth SDK peer. Node applications supply a protected fetch transport and a `Store` Layer.

Restore a bound `Account` with `sessions.restore(id)`. The browser and Node adapters block writes if refresh changes the PDS. For a custom `XrpcClient.fromSession` transport, verify the destination before every send, including retries.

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
