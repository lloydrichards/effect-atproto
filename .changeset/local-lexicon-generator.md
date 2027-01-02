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

Provide your platform’s FileSystem and Path services to read a directory, or pass decoded `Document` values directly to `generate`. By default the generated module only needs Effect and the SDK at runtime.

Generated schemas preserve `enum` and `const` as literal types and require the canonical `$type` tag on direct references to records.

Register application validation for `x-` properties with `LexiconGenerator.check` and `generate(sources, { extensions })`. Return `Result.succeed(args)` or `Result.fail(message)` from an optional argument mapper. Ship the referenced Effect Schema filter factories alongside the generated module.

Use `generate(sources, { representation: "native" })` to decode JSON bytes and CID links into `Uint8Array` and `LexCbor.CidLink`, including blob references and nested extra fields. The default keeps JSON wire objects and retains the `Syntax.Cid` brand on decoded links. For handwritten schemas, `Lexicon.object` checks that declared fields fit the index signature. Set `Lexicon.openUnion(members, { fallback: Lexicon.NativeValue })` to decode future variants while preserving each known member’s codec.

Pass `{ fragments: true }` to export reusable object and string schemas by canonical reference, including bundles with no records or endpoints.
