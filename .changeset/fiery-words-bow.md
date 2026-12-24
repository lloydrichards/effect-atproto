---
effect-atproto: minor
---

**Breaking change.** Missing identity results, repository state and XRPC metadata now use `Option` from `effect`. Explicit protocol `null` values stay `null`.

For example, pass `Option.some(bytes)` to open an existing snapshot or `Option.none()` to start with an empty repository. Return `Effect.succeedSome(value)` or `Effect.succeedNone` from `lookupHandle` and `traceFrame`.
