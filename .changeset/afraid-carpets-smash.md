---
"@effect-atproto/core": minor
---

Bind an existing AT Protocol OAuth session to its verified PDS with `XrpcClient.fromOAuthSession`. The OAuth client continues to handle sign-in, refresh and DPoP proofs.

```ts
const account = XrpcClient.fromOAuthSession(session);
```
