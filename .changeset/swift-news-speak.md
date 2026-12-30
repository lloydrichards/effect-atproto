---
"effect-atproto": minor
---

**Record addresses and field validation.** Build a record URI with `AtUri.record({ repo, collection, rkey })` or parse one with `AtUri.RecordPartsFromString`. `Syntax.Uri` and `Syntax.Language` validate URIs and language tags without changing their spelling.

Use `Tid.Order` to sort revisions and `LexCbor.CidLinkEquivalence` to compare CID links across libraries.
