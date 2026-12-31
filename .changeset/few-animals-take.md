---
effect-atproto: minor
---

Use `SignedRepo.Repository.openBlocks` to read a record or stage a signed batch from a trusted local head without loading a full CAR. The scoped view checks each fetched block against its CID.

```ts
const read = Effect.scoped(
  SignedRepo.Repository.use((repository) =>
    repository
      .openBlocks({ did, root, get })
      .pipe(Effect.flatMap((view) => view.getRecord({ collection, rkey }))),
  ),
);
```
