---
"effect-atproto": patch
---

XRPC uploads and subscriptions now release resources when their streams stop. Byte downloads still require a caller-provided `Scope`.
