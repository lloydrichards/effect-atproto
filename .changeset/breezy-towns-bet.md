---
"effect-atproto": minor
---

Import `Profile` and `Post` from `effect-atproto/bsky`. Read a public profile with `Profile.get`. A lookup by DID fails if the AppView returns a different DID.

Publish a plain-text `Post.Draft` with `Post.createWithSession(account, draft)` for a bound account or `Post.create` for an authenticated HTTP client. Both accept raw text, validate it with `Post.Text` and return a `Post.Receipt` with a checked `AtUri.Record`, CID and TID. Use `Post.PlainTextRecord` to read the record back.
