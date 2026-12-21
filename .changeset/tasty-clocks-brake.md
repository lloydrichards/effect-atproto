---
effect-atproto: patch
---

Fix TS2883 when libraries emit declarations for inferred XRPC queries and blob downloads. TypeScript can now reference `Query`, `Json`, `Bytes` and `ByteBody` through `effect-atproto`.
