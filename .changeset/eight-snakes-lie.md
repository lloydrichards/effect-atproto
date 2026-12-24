---
effect-atproto: minor
---

Stream a public blob from a PDS with `Sync.getBlob`. Pass the account DID and blob CID, then read the content type and optional length before consuming the stream inside `Effect.scoped`.
