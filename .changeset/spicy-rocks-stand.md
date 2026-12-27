---
"@effect-atproto/core": minor
---

Upload files with `Repo.uploadBlob` and save the returned blob reference in a record. Use `Lexicon.blob` to check the field’s MIME types and byte limit.

```ts
const image = Lexicon.blob({ accept: ["image/*"], maxSize: "2 MB" });
```
