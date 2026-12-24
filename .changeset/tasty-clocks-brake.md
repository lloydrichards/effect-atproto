---
effect-atproto: minor
---

**Breaking change.** The SDK now exports twelve modules from `effect-atproto` and matching subpaths. See [Upgrade from 0.1.1](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#upgrade-from-011) for renamed imports and call signatures.

- Use `Xrpc.json` and `Xrpc.bytes` for bodies. Call `XrpcClient.query` directly or acquire the client with `yield* XrpcClient.Client`.
- Replace `Collection.make` with `Lexicon.collection` and `Repo.collection` with `Repo.endpoints`. Pass a list descriptor to `Repo.streamRecords`.
- Replace `XrpcGroup.make` with `XrpcServer.group` and register handlers in `XrpcServer.layer(group, build)`.
- Pass `SignedRepo.RecordInput` to `stageCreate` and `stageUpdate`. Both methods restore CID links in records copied with `structuredClone`.

Libraries can now emit TypeScript declarations for inferred XRPC operations, client methods and blob downloads without TS2883.
