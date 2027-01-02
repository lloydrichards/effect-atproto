# effect-atproto

## 0.4.0

### Minor Changes

- 2c4411c: Use `SignedRepo.Repository.openBlocks` to read a record or stage a signed batch from a trusted local head without loading a full CAR. The scoped view checks each fetched block against its CID. Use `view.recordIndex` to compare stored paths and CIDs with the repository tree without reading record bodies.

  ```ts
  const read = Effect.scoped(
    SignedRepo.Repository.use((repository) =>
      repository
        .openBlocks({ did, root, get })
        .pipe(Effect.flatMap((view) => view.getRecord({ collection, rkey }))),
    ),
  );
  ```

- 0b93ce0: Use `Sessions` from `effect-atproto/oauth` to begin login, complete a callback, restore a bound account and sign out. Provide the Layer from `effect-atproto/oauth/browser` or `effect-atproto/oauth/node` with the corresponding optional OAuth SDK peer. Node applications supply a protected fetch transport and a `Store` Layer.

  Restore a bound `Account` with `sessions.restore(id)`. The browser and Node adapters block writes if refresh changes the PDS. For a custom `XrpcClient.fromSession` transport, verify the destination before every send, including retries.

  Choose a service proxy and labelers per authenticated XRPC call while keeping the request on the account’s PDS.

  ```ts
  const profile = account.client.query(getProfile, {
    params: { actor: account.did },
    routing: {
      proxy: { did: "did:web:api.bsky.app", service: "bsky_appview" },
      labelers: [{ did: "did:web:mod.example.com", redact: true }],
    },
  });
  ```

- 701d5ee: Generate TypeScript record collections and XRPC descriptors from local Lexicons with `effect-atproto/lexicon-generator`.

  ```ts
  import { Effect } from "effect";
  import * as LexiconGenerator from "effect-atproto/lexicon-generator";

  const build = LexiconGenerator.readDirectory("lexicons").pipe(
    Effect.flatMap(LexiconGenerator.generate),
  );
  ```

  Provide your platform’s FileSystem and Path services to read a directory, or pass decoded `Document` values directly to `generate`. By default the generated module only needs Effect and the SDK at runtime.

  Generated schemas preserve `enum` and `const` as literal types and require the canonical `$type` tag on direct references to records.

  Register application validation for `x-` properties with `LexiconGenerator.check` and `generate(sources, { extensions })`. Return `Result.succeed(args)` or `Result.fail(message)` from an optional argument mapper. Ship the referenced Effect Schema filter factories alongside the generated module.

  Use `generate(sources, { representation: "native" })` to decode JSON bytes and CID links into `Uint8Array` and `LexCbor.CidLink`, including blob references and nested extra fields. The default keeps JSON wire objects and retains the `Syntax.Cid` brand on decoded links. For handwritten schemas, `Lexicon.object` checks that declared fields fit the index signature. Set `Lexicon.openUnion(members, { fallback: Lexicon.NativeValue })` to decode future variants while preserving each known member’s codec.

  Pass `{ fragments: true }` to export reusable object and string schemas by canonical reference, including bundles with no records or endpoints.

### Patch Changes

- 5e92728: Use subpath imports such as `effect-atproto/XrpcClient`, `effect-atproto/Sync` and `effect-atproto/Lexicon` so esbuild can omit unused subscription and CBOR code from HTTP clients.

## 0.3.0

### Minor Changes

- f8de1ca: **OAuth sessions.** `XrpcClient.fromOAuthSession(session)` checks the account DID and `atproto` scope, then returns an account with a client bound to the session’s PDS. Your OAuth library handles sign-in and refresh.

  `XrpcClient.OAuthSendError` hides the underlying transport error. Custom `SessionClient<E>` adapters retain the typed cause in `reason.cause` for `Send` failures.

- e397f7e: **Bluesky profiles and posts.** The `effect-atproto` package now exports `Profile` and `Post` from `effect-atproto/bsky`. `Profile.get` looks up a public profile by handle or DID. For DID lookups, it verifies that the returned DID matches.

  Publish plain text with `Post.createWithSession(account, { text })` or use `Post.create` with an authenticated HTTP client. Both validate the text and return a `Post.Receipt` with the record URI, CID, record key and creation time.

- 9c1164b: **Breaking changes to XRPC, identity and records.**

  - **Clients.** Replace `XrpcClient.layer` with `XrpcClient.Client.layer`. Use `XrpcClient.Client` for the service requirement and `XrpcClient.Client["Service"]` for the client value. For subscriptions, call `XrpcClient.subscribe` directly and provide a WebSocket constructor.
  - **Endpoints.** Choose between complete descriptors or use one schema for all alternatives. Subscription messages must encode as CBOR maps. The router supplies the matched route. Use `XrpcServer.Request` and `XrpcServer.Handler` to type handlers.
  - **Identity.** The provider query moved from `Identity.resolveHandle` to `Identity.resolveHandleQuery`. For verified lookups, call `resolveHandle` on the `Identity.Resolver` service. Match failures on `error.reason._tag`, for example `"HandleNotFound"`. Rejected HTTP responses retain their status in `error.reason.status`.
  - **Collections.** Pass either `fields` or a custom `record` codec to `Lexicon.collection`. Use required codecs for the key and record. Bound endpoints check the key and `$type`. `Repo.streamRecords` now tracks the services needed to encode parameters.
  - **Identifiers.** Low-level endpoints now require validated `Syntax.Cid` and `Syntax.Tid` values. Create and update results from `Repo.applyWrites` now carry a URI of type `AtUri.Record`.

- 7f65619: **Blob uploads.** `Repo.uploadBlob` returns a blob reference you can store in a record. HTTP clients can stream the file. OAuth sessions take a `Uint8Array` so they can resend it after a nonce challenge.

  Use `Lexicon.blob({ accept: ["image/*"], maxSize: "2 MB" })` to check the reference’s MIME type and size.

- f7b404e: **Record addresses and field validation.** Build a record URI with `AtUri.record({ repo, collection, rkey })` or parse one with `AtUri.RecordPartsFromString`. `Syntax.Uri` and `Syntax.Language` validate URIs and language tags without changing their spelling.

  Use `Tid.Order` to sort revisions and `LexCbor.CidLinkEquivalence` to compare CID links across libraries.

- ca98a19: **Signed repositories (breaking change).** Repository and snapshot methods now take named options, such as `repository.open({ did, bytes })`. To stage writes, provide `SignedRepo.Signer.layerFromKeypair({ accountDid, keypair })` or `SignedRepo.Signer.layer(provider)`. Reads and verification need no signer.

  `snapshot.stageWrites({ writes })` stages 1–200 writes in one signed commit. Results follow request order. A repeated path rejects the entire batch with `SignedRepo.DuplicatePath`.

  Handle `SignedRepo.BackendUnavailable` when loading the repository layer and `SignedRepo.SigningError` when staging writes. `SignedRepo.VerificationError` distinguishes `Continuity`, `SignatureMismatch` and `InvalidData`.

## 0.2.0

### Minor Changes

- 3882828: Stream a public blob from a PDS with `Sync.getBlob`. Pass the account DID and blob CID, then read the content type and optional length before consuming the stream inside `Effect.scoped`.
- 7d688fe: **Breaking change.** Missing identity results, repository state and XRPC metadata now use `Option` from `effect`. Explicit protocol `null` values stay `null`.

  For example, pass `Option.some(bytes)` to open an existing snapshot or `Option.none()` to start with an empty repository. Return `Effect.succeedSome(value)` or `Effect.succeedNone` from `lookupHandle` and `traceFrame`.

- 45ca082: Read a repository’s commit CID and revision with `Sync.getLatestCommit`, check its hosting status with `Sync.getRepoStatus`, or page through repositories on a PDS or Relay with `Sync.listRepos`.
- 0617993: Look up a handle’s DID with `Identity.resolveHandle` and inspect the account’s collections, DID document and handle status with `Repo.describeRepo` ([#32](https://github.com/lloydrichards/effect-atproto/issues/32)). Use `Identity.Resolver` to verify the handle against the DID document.
- 28a2326: **Breaking change.** The SDK now exports twelve modules from `effect-atproto` and matching subpaths. See [Upgrade from 0.1.1](https://github.com/lloydrichards/effect-atproto/blob/fabd8c8aeab2db316eed81a031c888257b293f06/packages/atproto/GUIDE.md#upgrade-from-011) for renamed imports and call signatures.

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
