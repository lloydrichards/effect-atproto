# effect-atproto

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
