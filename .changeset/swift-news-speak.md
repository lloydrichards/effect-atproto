---
"@effect-atproto/core": minor
---

Validate URI and language fields with `Syntax.Uri` and `Syntax.Language`. Both schemas preserve the original spelling.

```ts
const link = Schema.Struct({ url: Syntax.Uri, language: Syntax.Language });
```
