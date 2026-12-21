---
"effect-atproto": patch
---

XRPC subscriptions encode and decode signed 64-bit integers outside JavaScript’s safe integer range as `bigint` without losing precision.
