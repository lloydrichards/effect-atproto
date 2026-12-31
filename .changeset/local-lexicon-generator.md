---
"effect-atproto": minor
---

Generate TypeScript record collections and XRPC descriptors from local Lexicons with `effect-atproto/lexicon-generator`.

```ts
import { Effect } from "effect";
import * as LexiconGenerator from "effect-atproto/lexicon-generator";

const build = LexiconGenerator.readDirectory("lexicons").pipe(
  Effect.flatMap(LexiconGenerator.generate),
);
```

Provide your platform’s FileSystem and Path services to read a directory, or pass decoded `Document` values directly to `generate`. The generated module only needs Effect and the SDK at runtime.
