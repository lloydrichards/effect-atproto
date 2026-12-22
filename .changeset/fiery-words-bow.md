---
effect-atproto: minor
---

Use `Option` from `effect` for missing SDK values. This breaking change distinguishes absence from explicit protocol `null` values.

- Check `Identity.parseWebDid`, `Identity.pdsOrigin`, `snapshot.head` and the results of `getRecord` and `stageDelete` with `Option.isSome` or `Option.isNone`.
- Pass `Option.some(bytes)` or `Option.none()` for the baseline in `SignedRepo.Repository` operations. Omit the third argument to `open` to skip the head check, pass `Option.none()` to require empty state or `Option.some(cid)` to pin the root.
- Return `Effect.succeedSome(value)` or `Effect.succeedNone` from `lookupHandle` and `traceFrame`. Read XRPC retry headers, response media types, remote messages and close reasons as `Option` values.
