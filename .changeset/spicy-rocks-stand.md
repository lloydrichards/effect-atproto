---
"effect-atproto": minor
---

**Blob uploads.** `Repo.uploadBlob` returns a blob reference you can store in a record. HTTP clients can stream the file. OAuth sessions take a `Uint8Array` so they can resend it after a nonce challenge.

Use `Lexicon.blob({ accept: ["image/*"], maxSize: "2 MB" })` to check the reference’s MIME type and size.
