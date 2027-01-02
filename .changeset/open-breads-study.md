---
effect-atproto: patch
---

Use subpath imports such as `effect-atproto/XrpcClient`, `effect-atproto/Sync` and `effect-atproto/Lexicon` so esbuild can omit unused subscription and CBOR code from HTTP clients.
