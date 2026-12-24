---
effect-atproto: patch
---

XRPC servers now log the endpoint NSID for handler defects, frame encoding failures and unexpected socket closures. If a subscription error cannot be encoded, the client receives `InternalServerError`.
