---
effect-atproto: minor
---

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
