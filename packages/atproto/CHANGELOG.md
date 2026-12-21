# effect-atproto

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
