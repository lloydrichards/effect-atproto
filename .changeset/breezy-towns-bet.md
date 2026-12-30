---
"effect-atproto": minor
---

**Bluesky profiles and posts.** The `effect-atproto` package now exports `Profile` and `Post` from `effect-atproto/bsky`. `Profile.get` looks up a public profile by handle or DID. For DID lookups, it verifies that the returned DID matches.

Publish plain text with `Post.createWithSession(account, { text })` or use `Post.create` with an authenticated HTTP client. Both validate the text and return a `Post.Receipt` with the record URI, CID, record key and creation time.
