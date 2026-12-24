---
type: Experiment
title: Lexicon open unions in Effect Schema
description: A synthetic fixture checks fallback validation, unknown field retention, and required nullable fields.
sources:
  - id: lexicon
    resource: https://atproto.com/specs/lexicon#union
    title: Lexicon union rules
  - id: effect-schema
    resource: https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/Schema.ts
    title: Effect 4.2.0 Schema source
---

# Lexicon open unions in Effect Schema

An open union admits future variants identified by `$type`. A variant whose tag is already known still needs to pass the referenced schema.[^lexicon] A broad Schema fallback that accepts any string tag can inadvertently accept a malformed known variant. Check the discriminator before the fallback succeeds, and choose explicitly whether to retain fields outside the typed projection.[^effect-schema]

## Reproduce

The original run used Bun 1.4.2 and Effect 4.2.0. Run the fixture against the installed Effect version from the workspace root.

````sh
awk '/^```ts$/{show=1;next} /^```$/{show=0} show' .docs/research/atproto/lexicon-open-union-probe.md | bun run -
````

```ts
import assert from "node:assert/strict";
import { Schema } from "effect";

const knownType = "example.test.record#known";
const known = Schema.Struct({
  $type: Schema.Literal(knownType),
  text: Schema.NullOr(Schema.String),
});
const rest = Schema.Record(Schema.String, Schema.Unknown);
const anyVariant = Schema.StructWithRest(
  Schema.Struct({ $type: Schema.String }),
  [rest],
);
const unknownTag = Schema.String.check(
  Schema.makeFilter(
    (tag) => tag !== knownType || "The known tag requires its own schema",
  ),
);
const unknownVariant = Schema.StructWithRest(
  Schema.Struct({ $type: unknownTag }),
  [rest],
);

const unguarded = Schema.decodeUnknownSync(Schema.Union([known, anyVariant]));
const guarded = Schema.decodeUnknownSync(Schema.Union([known, unknownVariant]));
const knownWithRest = Schema.decodeUnknownSync(
  Schema.StructWithRest(known, [rest]),
);

const malformedKnown = { $type: knownType, text: 42 };
const knownWithExtra = {
  $type: knownType,
  text: null,
  extra: "retained by rest",
};
const future = { $type: "example.test.record#future", extra: { count: 2 } };

assert.deepEqual(unguarded(malformedKnown), malformedKnown);
assert.throws(() => guarded(malformedKnown));
assert.throws(() => guarded({ $type: knownType }));
assert.deepEqual(guarded(knownWithExtra), { $type: knownType, text: null });
assert.deepEqual(knownWithRest(knownWithExtra), knownWithExtra);
assert.deepEqual(guarded(future), future);
assert.throws(() => guarded({ extra: { count: 2 } }));
console.log("7 assertions passed");
```

## Result and implications

The unguarded fallback accepted the malformed known member. The guarded decoder rejected it and kept the new variant's payload. A required nullable field accepted `null` and rejected absence. The plain known branch dropped an extra field, while the same branch with `StructWithRest` retained it.[^effect-schema]

This fixture isolates dispatch and presence semantics. Full Lexicon validation still needs legal type references, recursion into the AT data model, and validation of compound types. The fallback's `string` tag also overlaps known literals in TypeScript, so a generated API needs a narrowing strategy if callers use the decoded union. Compare explicit dispatch and a distinct unknown-variant result when testing [schema generation](research-questions.md) against existing validators.

[^lexicon]: [Lexicon union rules](https://atproto.com/specs/lexicon#union)

[^effect-schema]: [Effect 4.2.0 Schema source](https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/Schema.ts)
