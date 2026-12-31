---
type: Analysis
title: Effect SDK coverage and migration priorities
description: Measured Lexicon coverage, package boundaries and migration choices for the client, PDS, Relay and AppView.
status: draft
tags: [effect, typescript, interoperability, migration]
sources:
  - id: stack
    resource: https://atproto.com/guides/overview#network-architecture
    title: AT Protocol network architecture
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: XRPC specification
  - id: blobs
    resource: https://atproto.com/specs/blob
    title: Blobs specification
  - id: labels
    resource: https://atproto.com/specs/label
    title: Labels specification
  - id: package
    resource: ../../../../packages/effect-atproto/package.json
    title: Published surface and dependency boundaries
  - id: package-check
    resource: ../../../../packages/effect-atproto/scripts/check-package.sh
    title: Clean installs and browser consumer
  - id: explorer
    resource: ../../../../examples/repo-explorer/main.ts
    title: Read public collections and records
  - id: bot
    resource: ../../../../examples/bluesky-bot/main.ts
    title: Publish and verify one post
  - id: adapter
    resource: ../../../../packages/core/src/internal/signedRepo.ts
    title: Optional backend loading and private CID and CBOR imports
  - id: exports
    resource: ../../../../packages/core/src/index.ts
    title: Public Effect modules
  - id: definitions
    resource: ../../../../packages/core/src/Lexicon.ts
    title: Record schemas, collection key policy and JSON validation
  - id: repository-api
    resource: ../../../../packages/core/src/Repo.ts
    title: Collection-specific record endpoints and pagination
  - id: identifiers
    resource: ../../../../packages/core/src/Tid.ts
    title: TID conversion and generation using the shared Syntax schema
  - id: operations
    resource: ../../../../packages/core/src/internal/RepoLexicons.ts
    title: Generated operation registry
  - id: generator
    resource: ../../../../packages/core/src/LexiconGenerator.ts
    title: Effect Lexicon generation
  - id: schema-probe
    resource: ../../../../test/reference-pds/schema-probe.mjs
    title: Generated Effect and official schema comparisons
  - id: schema-matrix
    resource: https://github.com/lloydrichards/effect-atproto/blob/8ba8b89a1284af244d503a7836728e5289786220/test/reference-pds/schema-probe.mjs
    title: Original generated schema comparison
  - id: schema-versions
    resource: ../../../../test/reference-pds/package-lock.json
    title: Reference Lexicon builder and validator versions
  - id: query-params
    resource: ../../../../packages/core/src/internal/queryParams.ts
    title: XRPC URL parameter binding
  - id: calendar
    resource: https://www.rfc-editor.org/rfc/rfc3339.html#section-5.7
    title: Restrictions on day-of-month values
  - id: statusphere-build
    resource: ../../../../examples/statusphere/Generate.ts
    title: Bun build script for Statusphere
  - id: statusphere
    resource: ../../../../examples/statusphere/lexicons/status.json
    title: Single-grapheme Statusphere record
  - id: generator-guide
    resource: ../../../../packages/effect-atproto/GUIDE.md#generate-a-collection
    title: Node build script for a local collection
  - id: measurement
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/sdk-coverage.mjs
    title: Reproducible coverage and fixture probe
  - id: browser
    resource: ../../../../apps/client/src/BrowserLogin.ts
    title: Browser session and account-bound writes
  - id: storage
    resource: ../../../../apps/pds/src/pds/Repository.ts
    title: Repository transaction and public sequence
  - id: stream
    resource: ../../../../packages/domain/src/RepoStream.ts
    title: Demo stream specialization
  - id: relay
    resource: ../../../../apps/relay/src/Relay.ts
    title: Replay, recovery and cursor transactions
  - id: follow
    resource: ../../../../apps/appview/src/AppView.ts
    title: AppView restart and failure policy
  - id: projection
    resource: ../../../../apps/appview/src/Projection.ts
    title: Text post decoding
  - id: fixture-baseline
    resource: ../../../../test/interop/README.md
    title: Pinned syntax exceptions and data model checks
  - id: interop-probes
    resource: ../../../../test/reference-pds/README.md#verify-both-directions-for-01
    title: Independent SDK and PDS checks for the first release
  - id: release-checks
    resource: ../../../../package.json
    title: Workspace interoperability command
  - id: official
    resource: https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff
    title: TypeScript SDK, protocol Lexicons, PDS and AppView
  - id: bluesky
    resource: https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75
    title: Bluesky SDK and application Lexicons
  - id: indigo
    resource: https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd
    title: Go Relay and Tap
  - id: interop
    resource: https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b
    title: Protocol interoperability fixtures
---

# Effect SDK coverage and migration priorities

Keep one `effect-atproto` runtime for shared schemas, requests and repository operations. The [package map](#what-to-own-and-what-to-reuse) distinguishes the SDK from the official libraries it reuses and the policies each application owns.

## What works today

The [two-PDS demo](../two-pds-proof-of-concept.md) exercises browser OAuth, signed writes, verified replay and indexing on a controlled network. The [mixed-server probe](../two-pds-proof-of-concept.md#mixed-server-replay) compares a restart with a clean rebuild across both demo servers and a stock PDS.

The SDK bundles 15 generated operations. `Identity.resolveHandleQuery`, `Repo.describeRepo`, `Repo.uploadBlob`, `Sync.getLatestCommit`, `Sync.getRepoStatus`, `Sync.listRepos` and `Sync.getBlob` extend the original eight.[^operations] Callers can also define XRPC endpoints by hand.

### What the generator can produce

For a custom collection, use [the generator subpath](#generating-a-custom-collection) with the complete set of local definitions. The catalog counts below describe an earlier experiment. Support for named strings, blobs, recursive references and grapheme limits has since expanded.

The baseline at `7346679` on 2026-12-20 bundled five record operations, batch writes, a CAR download and a repository subscription. Those eight documents and one shared definition document matched upstream after removing description strings. The table keeps those bundled counts alongside the generator results after adding collection and union support.[^measurement]

The probe ran each query, procedure and subscription separately with the definitions reachable from its `main`. It counted source emission, including deprecated methods. Record definitions, permission sets and shared types do not count as operations. After adding nested unions, operation coverage increased from 124 to 129. The separate record pass generated 2 of 4 protocol and 12 of 20 Bluesky collections. All 143 generated modules compiled in a temporary copy of the package with its declaration build enabled. An emitted descriptor still needs wire tests and a caller or handler.

| Catalog                                                                                                                     | Bundled | Generated | What the count reveals                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------- | ------: | --------: | ----------------------------------------------------------------------------------------------------------------------------------- |
| [com.atproto](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto) |       8 |  79 / 119 | Includes admin, temporary and Spaces APIs. The three rows below are subsets.                                                        |
| `com.atproto.identity`                                                                                                      |       0 |     9 / 9 | The SDK now bundles `resolveHandle`. Fetch the DID document separately to verify the handle.                                        |
| `com.atproto.repo`                                                                                                          |       6 |    9 / 10 | `applyWrites` now uses nested closed unions. `uploadBlob` needs a blob result schema.                                               |
| `com.atproto.sync`                                                                                                          |       2 |   14 / 16 | `listHosts` and `getHostStatus` reference a named string definition. The generator requires object references there.                |
| [app.bsky](https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky)          |       0 |  50 / 132 | Both `getProfile` and `getTimeline` first fail on `displayName` with `maxGraphemes`. The 20 record Lexicons are outside this count. |

The [post schema](https://github.com/bluesky-social/bsky/blob/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky/feed/post.json) is a better milestone than a percentage. It exercises record keys, grapheme and UTF-8 byte limits, language tags, replies, facets, embeds and open unions. Generating every admin method would do little for those cases.

### Compatibility findings

The two-way check runs the workspace SDK against a disposable official PDS and the official `@atproto/lex` client against the Effect PDS. Both paths exercise record creation, reads, paginated listing, edits and deletion. They check a stale write with a changed body and a missing record. The stock PDS can accept an identical put as a no-op before checking the precondition. The demo writer accepts a narrower text-post shape than the indexer can read.[^interop-probes]

- **The AppView now projects rich posts.** Adding only `langs: ["en"]` previously stopped ingestion. A regression test now follows signed posts with facets, an unknown embed, a reply, an invalid update and a labeled update across two restarts. The text-only view hides records carrying `labels` and removes stale rows when a replacement is unusable. Integrity and storage failures still stop the checkpoint. This is a projection of the fields needed by the demo. Full post schema generation remains open.
- **The new descriptors work with the stock PDS.** The reference probe checked the language extension on the snapshot and the collection-bound query. A single `Repo.applyWrites` request moved the record by deleting and creating under a new key. Both ordered result tags and the reread matched. The demo PDS still needs local batch staging.
- **The Relay handles identity hints upstream.** The stock PDS probe read identity, account, commit and sync events. The final commit and record matched `getRepo`. The Relay uses `#identity` to refresh unpinned bindings. Its downstream descriptor includes `#commit`, `#account`, `#sync` and `#info`.[^stream][^relay]
- **Replay differs across providers.** The [event stream spec](https://atproto.com/specs/event-stream) describes inclusive replay, while the [reference PDS range query](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src/sequencer/sequencer.ts#L106-L122) selects later sequences. The Relay accepts either boundary. The AppView requires the saved sequence and checks the commit CID or the entire account or sync payload to detect a replaced log. These different guarantees explain [why replay policy stays in each app](../two-pds-proof-of-concept.md#mixed-server-replay).[^follow]
- **Fixture differences need interpretation.** The Effect schemas matched 470 of 479 syntax cases across nine formats and all 17 JSON object cases. Eight generic CID examples exceed the package's lowercase base32 DASL profile. The other difference was a 287-character NSID whose authority exceeds the [253-character limit](https://atproto.com/specs/nsid). In a separate comparison, `@atproto/lex-schema` 0.4.2 accepted two of those eight CIDs and the long NSID. The fixture suite records all nine exceptions and fails on new differences.[^fixture-baseline]

## What to own and what to reuse

Read an authoritative record from the account's current PDS. A public feed can come directly from an AppView. For an authenticated request, `XrpcClient.fromSession` fixes the origin to the verified PDS. In the [proposed proxy API](../effect/oauth-client-api-design.md#authenticate-at-the-pds), the service DID and fragment identify the destination behind that PDS.[^stack][^xrpc]

```mermaid
flowchart LR
    Lexicon["Lexicon documents"] --> Descriptors["Typed endpoint descriptors"]
    Descriptors --> Unary["XRPC over Effect HttpClient"]
    Descriptors --> Server["XRPC handlers over Effect HttpRouter"]
    Descriptors --> Streams["Subscriptions over Effect Socket/Stream"]
    Identity["Identity resolution"] --> Routing["Origin and service routing"]
    Identity --> Session["OAuth/session service"]
    Routing --> Unary
    Session --> Unary
    Codecs["AT data-model codecs"] --> Descriptors
    Codecs --> Repo["Local repository verification"]
    Repo --> Sync["Verified sync consumer"]
    Streams --> Sync
```

Keep network lookups outside pure codecs. Blob transfers have their own media and lifetime rules. Applications decide how to apply labels and which [synchronization guarantees](../protocol/synchronization.md) their consumers need.[^blobs][^labels]

Use the [official Lex SDK](official-lex-sdk.md) as the TypeScript baseline and [Bluesky SDK](https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75/packages/sdk) for application behavior. The [official package inventory](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/README.md) groups the libraries by responsibility. Names without a scope in this table use `@atproto/`.

| Official packages and responsibilities                                                                                                                                      | Effect boundary and remaining work                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `syntax`, `did`, `identity` and the `@atproto-labs` resolvers parse identifiers, resolve handles and verify bindings.                                                       | Keep `Syntax`, `Tid` and `Identity.Resolver`. Add URI and language formats, record URI construction, DNS TXT lookup, cache expiry and forced refresh. Keep network policy in the resolver Layer. Use the [official resolver](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/identity) or guarded outbound transport for untrusted hosts.                                      |
| `lex-data`, `lex-json`, `lex-cbor` and `car` handle data values, links, bytes and archives.                                                                                 | Use `Lexicon.JsonValue` and `Lexicon.JsonObject` for wire JSON, `LexCbor.from` for CBOR and `Car` for archives. The SDK now handles CBOR and CID links locally. Add typed blob and strong references, JSON-to-native round trips and bounded CAR reading. Compare with the official codecs before adding custom conversions.                                                                                                    |
| `lex`, `lex-installer`, `lex-resolver`, `lex-document`, `lex-builder` and `lex-schema` supply CLI, acquisition, validation, generation and runtime schemas.                 | Reuse installation and CID pinning for wider catalogs. Generate Effect Schema and XRPC values from reviewed inputs. Records, key rules and nested unions now work for supported fields. Add named scalar refs, constants, enums, defaults and lazy recursive refs. Keep unsupported nodes as located errors.                                                                                                                    |
| `lex-rpc`, `lex-client`, `ws-client` and `lex-server` cover routing, transport, subscriptions, account helpers and handlers. The reference services also use `xrpc-server`. | Share `Xrpc` descriptors between `XrpcClient` and `XrpcServer`. Keep grouping and handler coverage on the [server](../effect/xrpc-api-design.md#server-contract-handlers-and-routes). Add typed proxy and labeler headers, response metadata such as repository revision, and a reconnect policy above single-socket streams.                                                                                                   |
| `oauth-client` with browser, Node and Expo adapters, `oauth-provider`, `oauth-resolver`, `oauth-scopes`, `oauth-types` and the JWK packages implement authorization.        | Use the [agreed session API](../effect/oauth-client-api-design.md) around official clients. Bind sessions with `XrpcClient.fromSession`. Protect routes with `.requireAccount` and supply `XrpcServer.AccountVerifier`. The app supplies grant policy. Reuse discovery, PAR, PKCE, DPoP, refresh and verification. Give each session a single owner for refresh and replay.                                                     |
| `repo`, `crypto` and `car` implement block storage, Merkle Search Trees, signing, diffs and proofs.                                                                         | Keep remote CRUD and pagination in `Repo`. Keep `SignedRepo.Repository` as an optional adapter for local staged writes, verification and recovery. Add batch staging and a durable block store before large repositories. Reuse official signing, tree updates and proof verification.                                                                                                                                          |
| `sync` consumes the firehose, `tap` connects to a separate verified sync service and `@bsky/jetstream` consumes filtered JSON.                                              | Keep raw `Sync` descriptors independent of the processing strategy. Skip deprecated `getHead` and `getCheckout`. Provide scoped streams and explicit checkpoint ownership. Use [Tap](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/tap) for a filtered backfill experiment. Use Jetstream where the application trusts decoded events. Keep raw CARs for independent verification. |
| `@bsky/sdk` provides application Lexicons, actions, rich text and moderation. The [legacy Agent](official-legacy-api.md) uses `api`, `lexicon`, `xrpc` and `lex-cli`.       | Adapt official Bluesky actions where needed. Keep facets, preferences and moderation policy out of the protocol runtime. Avoid reproducing the Agent namespace, password session stack or a second CLI for resolving Lexicons.                                                                                                                                                                                                  |
| `pds`, `bsky`, `bsync` and `ozone` are service implementations. `dev-env` and `dev-infra` support integration testing.                                                      | Run reference services for differential tests. Keep hosting, databases, sequencing, projections and operational policy in apps. Defer `space`, `lex-space`, STAR archives, chat and moderation administration until a consumer needs them.                                                                                                                                                                                      |

### Shared schemas and application policy

1. **Collection descriptor.** `Lexicon.collection` binds the collection NSID, required record `$type`, record-key rule and schema. `Repo.endpoints` specializes five CRUD descriptors. A projection can decode `definition.record` without constructing any endpoints. Use `Syntax.Tid` to validate post keys and `Tid.Generator` to allocate them. A singleton profile can require the literal key `self`.[^definitions][^repository-api][^identifiers] Let CRUD, batch writes and projections share it. Check the collection, key and record together. Preserve caller-supplied codec requirements and open fields on edits. Use the [open union probe](../lexicon-open-union-probe.md) to reject invalid known variants while retaining future ones.
2. **Session-bound operations.** Expose account selection, login, callback, restore and sign-out through a scoped adapter. For proxied queries keep the verified PDS origin fixed and express the target as a service DID and fragment. Extend authenticated byte uploads with a replayable body factory or an explicit non-replayable error. Test nonce retry, cancellation and an ambiguous write outcome before retrying a mutation. The [OAuth experiment](../effect/oauth-reference-spike.md) showed that a late replacement token can stay valid after the cleanup deadline even though local sign-out succeeded.
3. **Checkpointed stream consumption.** Separate the upstream sequence, per-DID head and downstream sequence. Let the app persist its changes and checkpoint in one transaction. Bound queued work, serialize updates for one DID, and advance only past completed events. Handle `#identity` by refreshing bindings, `#account` by applying hosting status, and `#sync` by reconciling repository state. Distinguish verified, trusted and unverified inputs at the consumer boundary.

## How hard is each migration?

Difficulty rates the next useful deployment beyond the demo. Low means descriptor or adapter work, medium adds a new stateful boundary, and high requires durable recovery, trust decisions or operating an external service.

| Role        | Reuse now                                                                                                                                                                                                         | Next milestone and acceptance test                                                                                                                                                                                                                  | Defer or delegate                                                                                                                                                                                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Client**  | Low for public reads and text CRUD. The browser already uses `oauth-client-browser` and IndexedDB.                                                                                                                | Medium for the reusable session and authenticated media. Restore an account, read a profile through the PDS proxy, upload an image, create a post and edit it without losing extra fields. Reject a stale CID.                                      | Keep official browser and Node clients, rich text and moderation. The current bound transport handles JSON and empty bodies only.                                                                                                                                                                                                |
| **PDS**     | Low for more read handlers. The demo has one account per process, loopback identity, in-memory issuer state and transactional SQLite snapshots.                                                                   | High for a general host. Start with two DIDs on one PDS, isolated keys, per-account revisions and a single public sequence. Crash a mixed batch and verify one commit and event or neither. Then add blob finalization, cleanup and account events. | Use the [official PDS](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src) for public hosting, account lifecycle, PLC operations, migration, service authentication, proxying and abuse controls.                                                                          |
| **Relay**   | Medium for a private network. Accounts on one host share a subscription and cursor. Each DID has its own verified head. Snapshots are buffered, with a 16 MiB recovery cap, 200 operations and a 2 MB diff limit. | High for federation. Test rotation, migration and retention gaps at scale with slow consumers. Check that stalled hosts stay isolated and failed proofs leave checkpoints intact.                                                                   | Use [Indigo Relay](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/relay) for public aggregation. The TypeScript `sync` package is a consumer. Host admission, rate limits, durable fan-out and operations remain service work.                                                       |
| **AppView** | Low for another projection on a trusted local feed. It trusts Relay verification, reads record blocks and serves `com.example.appview.getTimeline`.                                                               | Medium for a public, narrow index. Backfill and join live events after the Relay drops or replaces a checkpoint. Compare the rebuilt index with a clean replay, including edits while an account is hidden.                                         | High for Bluesky parity. Use existing Bluesky views for personalized feeds, graph hydration, moderation and search. The [open implementation](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/bsky/src) includes a test data plane. Bluesky's production data plane is private. |

## Package boundaries

`effect-atproto` owns protocol schemas, repository operations and XRPC. Only the signed repository Layer loads the optional `@atproto/repo` peer. The browser client excludes that backend.[^exports][^package][^adapter][^package-check]

The `effect-atproto` package includes `effect-atproto/bsky` as a subpath. The two entry points are developed in separate private workspaces and ship together.[^package][^package-check] Bluesky uses the caller's core client for profile lookup and plain-text posts. The application owns authentication and chooses the PDS. The [XRPC design](../effect/xrpc-api-design.md) explains how session binding stays separate from operation definitions.[^definitions][^repository-api]

### Generating a custom collection

Ship `generate` on `effect-atproto/lexicon-generator` and keep the generator out of the root entry. Generation takes named JSON texts or decoded `Document` values and needs no platform services. Keep file access in `readSource` and `readDirectory`, which use the caller’s Effect services. This preserves platform errors separately from tagged generation reasons. The application controls schema acquisition, pinning, formatting and file writes. The generated module imports public SDK modules and Effect. A separate tooling package would add another version to coordinate without removing a required dependency.[^generator][^package][^generator-guide]

Statusphere pipes `readDirectory` into `Effect.flatMap(generate)` with Bun services. An independent build project runs the guide's Node script with the same local Lexicon and fetch disabled. Its output matches generation from both a single file and a decoded object. A separate npm project compiles the result and emits declarations with only the packed SDK and Effect installed. The formatted result matches the checked-in collection.[^statusphere-build][^package-check]

With the stock PDS fixture, the runtime project sends exactly three requests for the collection. Both `getRecord` and `listRecords` return the record, URI and CID from `createRecord`. Only the fixture supplies the disposable write grant.[^statusphere][^package-check][^interop-probes]

The packaging comparison used Node 26.13.0, npm 11.20.0, Bun 1.5.0 and Effect 4.2.1. Local SDK tarballs grew from 124,790 bytes at `1bde90d2` to 135,688 bytes including the generator and guide. Both client installs contained two packages. For the Statusphere collection alone, `bun build Statusphere.ts --target browser --minify` produced identical 98,026-byte bundles. TypeScript emitted identical 389-byte collection declarations. The browser build excluded the generator and platform adapters. This measurement covers one collection.[^package-check]

### Generated schema parity

Run `bun run test:interop` to compare the packed generator with `@atproto/lex` 0.8.5, `@atproto/lex-builder` 0.1.27 and `@atproto/lex-schema` 0.4.3. Both generators read the same local documents. The maintained probe checks query defaults, Statusphere grapheme and byte limits, and the two differences below.[^schema-probe][^schema-versions]

In the original comparison, the generators agreed on 55 cases covering optional defaults, required nullable fields, cross-document and recursive references, open and closed unions, blob metadata, all eleven string formats, grapheme counts and byte limits. Public generated JSON object codecs retain extra fields, including fields nested through a reference. A referenced object can omit its tag. If present, the tag must match its definition.[^generator][^schema-matrix]

Two more cases pin differences. The XRPC router binds declared query fields, so the generated parameter schema drops an undeclared cursor that the official parser retains. Effect rejects `2026-02-29T00:00:00Z` because February has 28 days that year. The official parser accepts it. Review these expectations on dependency updates. The comparison does not establish [full catalog coverage](../research-questions.md#shared-protocol-research).[^query-params][^calendar][^schema-probe]

## Assessment revisions and current checks

A public read with the repository explorer resolved a handle, listed its collections and returned a like record. `Profile.get` returned the Bluesky profile from the public AppView. In a temporary project, the bot used packed core and Bluesky packages to log in, post, verify the receipt and log out against a simulated PDS. No live post was made.[^explorer][^bot]

Use the reference instructions in the root contributor guide. The checkouts used here were [atproto c359beb](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff), [bsky 54361bc](https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75), [indigo 1d18feb](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92) and [interop fixtures 056e574](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b). The assessment used [repo 0.12.2](https://github.com/bluesky-social/atproto/tree/5f7d2bfb9a7e1eb7f48f13e11867163a8d627498/packages/repo). The checkout now pins the optional peer to 0.13.0, matching the scanned branch.[^package]

The original catalog measurements and browser OAuth run used archived scripts.[^measurement] The current interoperability checks use disposable loopback accounts and native SQLite bindings.[^interop-probes][^release-checks]

```sh
npm ci --prefix test/reference-pds
bun run test
bun run test:interop
```

A clean npm consumer of both SDK tarballs shared one copy of Effect and emitted declarations that compiled downstream. Controlled XRPC responses confirmed that `Profile.get` rejects missing or invalid DIDs and handles. `Post.create` rejected missing or invalid CIDs and URIs for another account, another collection or an invalid record key. Each case sent one request.

The original workspace run and reference probes passed with the two telemetry checks skipped. The local probes leave public federation, production load, wire behavior across the full catalog and Bluesky feature parity untested.

[^package]: Explicit module subpaths and required and optional peer versions.

[^explorer]: A clean npm consumer with only packed core and Effect resolved a public handle and described its repository. The Bun CLI also used `@effect/platform-bun`. Against controlled responses it stopped at the requested record limit, rejected a repeated cursor and preserved earlier output after an HTTP failure. Closing stdout before the first record stopped pagination after one request.

[^bot]: Bot command and record verification.

[^adapter]: Dynamic reference package import and relative imports from private modules.

[^exports]: The root exposes a module namespace for each public concept.

[^definitions]: The collection key and record schema can be used independently of the XRPC endpoints.

[^repository-api]: The repository module binds a collection to five typed operations.

[^identifiers]: The TID module uses the shared identifier schema for conversion and generation.

[^operations]: The generated registry contains one identity, eight repository and six sync operations.

[^generator]: Public input, generated TypeScript and located failures.

[^generator-guide]: Local file generation and typed repository endpoints.

[^schema-probe]: Shared cases and the two separately asserted differences.

[^schema-matrix]: Strict reference parsing and Effect round trips at revision `8ba8b89a`.

[^schema-versions]: The reference project pins the CLI, code generator and validation library.

[^query-params]: The URL decoder walks declared field descriptors.

[^calendar]: RFC 3339 §5.7 limits the day according to the month and year.

[^statusphere-build]: The build reads the Lexicon directory, formats the output and checks for stale generated code.

[^statusphere]: A single grapheme up to 32 UTF-8 bytes and a creation timestamp.

[^stream]: Event tags supported by the demo stream.

[^relay]: Identity refresh, account events and snapshot recovery.

[^follow]: AppView checks before resuming a saved projection.

[^measurement]: The archived SDK coverage script measured catalog support and compared fixture classifications.

[^fixture-baseline]: CID profile, NSID authority length and review of fixture updates.

[^interop-probes]: Reference fixture setup, operation matrix and known differences.

[^release-checks]: The `test:interop` script checks fixtures, packed discovery reads, sync, Lex, mixed replay and rich posts.

[^package-check]: The clean client check defines the browser imports and verifies that the optional backend stays out of the install.

[^stack]: [AT Protocol network architecture](https://atproto.com/guides/overview#network-architecture)

[^xrpc]: [XRPC specification](https://atproto.com/specs/xrpc)

[^blobs]: [Blobs specification](https://atproto.com/specs/blob)

[^labels]: [Labels specification](https://atproto.com/specs/label)
