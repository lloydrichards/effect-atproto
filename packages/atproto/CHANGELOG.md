# effect-atproto

## 0.2.1

### Patch Changes

- 053862d: Link the npm package homepage to the [effect-atproto documentation](https://effect-atproto.lloydrichards.dev/).

## 0.2.0

### Minor Changes

- 3882828: Stream a public blob from a PDS with `Sync.getBlob`. Pass the account DID and blob CID, then read the content type and optional length before consuming the stream inside `Effect.scoped`.
- 7d688fe: **Breaking change.** Missing identity results, repository state and XRPC metadata now use `Option` from `effect`. Explicit protocol `null` values stay `null`.

  For example, pass `Option.some(bytes)` to open an existing snapshot or `Option.none()` to start with an empty repository. Return `Effect.succeedSome(value)` or `Effect.succeedNone` from `lookupHandle` and `traceFrame`.

- 45ca082: Read a repository’s commit CID and revision with `Sync.getLatestCommit`, check its hosting status with `Sync.getRepoStatus`, or page through repositories on a PDS or Relay with `Sync.listRepos`.
- 0617993: Look up a handle’s DID with `Identity.resolveHandle` and inspect the account’s collections, DID document and handle status with `Repo.describeRepo` ([#32](https://github.com/lloydrichards/effect-atproto/issues/32)). Use `Identity.Resolver` to verify the handle against the DID document.
- 28a2326: **Breaking change.** The SDK now exports twelve modules from `effect-atproto` and matching subpaths. See [Upgrade from 0.1.1](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#upgrade-from-011) for renamed imports and call signatures.

  - Use `Xrpc.json` and `Xrpc.bytes` for bodies. Call `XrpcClient.query` directly or acquire the client with `yield* XrpcClient.Client`.
  - Replace `Collection.make` with `Lexicon.collection` and `Repo.collection` with `Repo.endpoints`. Pass a list descriptor to `Repo.streamRecords`.
  - Replace `XrpcGroup.make` with `XrpcServer.group` and register handlers in `XrpcServer.layer(group, build)`.
  - Pass `SignedRepo.RecordInput` to `stageCreate` and `stageUpdate`. Both methods restore CID links in records copied with `structuredClone`.

  Libraries can now emit TypeScript declarations for inferred XRPC operations, client methods and blob downloads without TS2883.

- f1ef8ba: The SDK now requires `effect@4.2.1`. Applications that provide `SignedRepo.Repository.layer` also need `@atproto/repo@0.13.0`.

### Patch Changes

- 50749fc: XRPC servers now report invalid handler bindings and duplicate routes at startup with an `XrpcBindingError` defect.
- a0353c4: Editor tooltips now show SDK quickstarts, usage examples and guidance on handling errors.
- 277fc21: XRPC servers now log the endpoint NSID for handler defects, frame encoding failures and unexpected socket closures. If a subscription error cannot be encoded, the client receives `InternalServerError`.

## 0.1.1

### Patch Changes

- 35d336c: `LexCbor.CidLink` restores `equals()` and `toString()` after `structuredClone`. Use `LexCbor.CidLinkFromString` to convert between lowercase base32 CIDs and native links.
- 1ec4a50: The SDK now handles CBOR and CID links locally, so the default install requires only `effect`. Install `@atproto/repo` separately for `SignedRepo.Repository.layer`.
- 35d336c: XRPC subscriptions encode and decode signed 64-bit integers outside JavaScript’s safe integer range as `bigint` without losing precision.
- 35d336c: `XrpcServer` rejects cached handlers when their `RequireAccount` policy differs from the target group’s policy. Narrow the group before registering handlers and bind one endpoint at a time.
- 35d336c: `XrpcClient` preserves result types and required services when you choose an endpoint at runtime. If parameters, body types or message schemas vary, choose between complete descriptors.
- 35d336c: XRPC uploads and subscriptions now release resources when their streams stop. Byte downloads still require a caller-provided `Scope`.

## 0.1.0

### Minor Changes

- f702840: Define typed records with `Collection.make` and bind repository operations with `Repo.collection`. Use `Lexicon.openUnion` to preserve future variants and `Repo.applyWrites` to submit a batch to a compatible PDS.
- a9c6711: Trace individual XRPC subscription frames with OpenTelemetry. Supply `traceFrame` when subscribing or serving a subscription to select the causal parent for each frame.
- ebcde8e: Read, create, update, and delete repository records, stream paginated collections, and follow repository events through Effect Schema-backed AT Protocol APIs.

  `Repo.putRecord` and `Repo.deleteRecord` accept a `swapRecord` CID to protect a write against a stale record version. `Repo.streamRecords` follows `listRecords` cursors on demand. Use `Sync.getRepo` to fetch a CAR snapshot.

  Install `@atproto/repo@0.12.2` in applications that provide `SignedRepo.Repository.layer`. Other applications can omit this peer.

  Use the generated subscription descriptor with an Effect XRPC client.

  ```ts
  import { Sync, type XrpcClient } from "effect-atproto";

  const events = (client: XrpcClient["Service"]) =>
    client.subscribe(Sync.subscribeRepos, {
      origin: "https://pds.example.org",
      params: { cursor: 0 },
    });
  ```

### Patch Changes

- ddaa5a9: Decode signed 64-bit integers outside JavaScript's safe number range as `bigint` in `LexCbor.from`. Applications can now read record extensions containing these integers without losing precision. Encoding still requires safe integers.
