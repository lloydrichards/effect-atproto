---
effect-atproto: patch
---

Decode signed 64-bit integers outside JavaScript's safe number range as `bigint` in `LexCbor.from`. Applications can now read record extensions containing these integers without losing precision. Encoding still requires safe integers.
