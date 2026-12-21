---
"effect-atproto": patch
---

`LexCbor.CidLink` restores `equals()` and `toString()` after `structuredClone`. Use `LexCbor.CidLinkFromString` to convert between lowercase base32 CIDs and native links.
