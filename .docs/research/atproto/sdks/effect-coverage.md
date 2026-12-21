---
type: Analysis
title: Effect SDK coverage and migration priorities
description: Measured Lexicon coverage, package boundaries and migration choices for the client, PDS, Relay and AppView.
status: draft
tags: [effect, typescript, interoperability, migration]
sources:
  - id: package
    resource: ../../../../packages/atproto/package.json
    title: Published surface and dependency boundaries
  - id: exports
    resource: ../../../../packages/atproto/src/index.ts
    title: Public Effect modules
  - id: generator
    resource: ../../../../packages/atproto/scripts/lexicon/Generate.ts
    title: Effect Lexicon generation
  - id: measurement
    resource: ../../../../experiments/sdk-coverage.mjs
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

**Keep one `effect-atproto` runtime for the first release.** Give developers a way to define a collection once and use it for reads, writes and indexing. Keep the official implementations for OAuth, signing, repository proofs and Bluesky application behavior. The best next interoperability test is to index posts from the stock PDS alongside the two demo PDSes, including a restart and a post with optional fields.

This recommendation builds on the [SDK design map](../effect-sdk-map.md) and the [two-PDS demo](../two-pds-proof-of-concept.md). The baseline was `7346679` on 2026-12-20. The updated counts below include the first collection and union implementation. The scoped package names below are proposals.

## What works today

A browser signs in with the official browser client and writes through an Effect XRPC session. Each local PDS stores a signed snapshot and its event together. The Relay verifies the transition before publishing it under its own sequence. The AppView updates its text index and checkpoint together. The UI reads a custom public timeline. This demonstrates the write, replay and indexing path for a controlled network.

The package exports **eight generated operations** through `Repo` and `Sync`. They cover create, put, delete, get and list records, batch writes, a CAR download and a repository subscription. The ninth bundled document supplies shared definitions. All nine matched the upstream documents after removing description strings. Callers can already define additional XRPC endpoints by hand.

### What the generator can produce

The probe ran each query, procedure and subscription separately with the definitions reachable from its `main`. It counted source emission, including deprecated methods. Record definitions, permission sets and shared types do not count as operations. After adding nested unions, operation coverage increased from 124 to 129. The separate record pass generated 2 of 4 protocol and 12 of 20 Bluesky collections. All 143 generated modules compiled in a temporary copy of the package with its declaration build enabled. Only the eight bundled operations ship here. An emitted descriptor still needs wire tests and a caller or handler.

| Catalog                                                                                                                     | Bundled | Generated | What the count reveals                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------- | ------: | --------: | ----------------------------------------------------------------------------------------------------------------------------------- |
| [com.atproto](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto) |       8 |  79 / 119 | Includes admin, temporary and Spaces APIs. The three rows below are subsets.                                                        |
| `com.atproto.identity`                                                                                                      |       0 |     9 / 9 | Replace the demo's handwritten `resolveHandle` contract first. A response still needs reverse verification.                         |
| `com.atproto.repo`                                                                                                          |       6 |    9 / 10 | `applyWrites` now uses nested closed unions. `uploadBlob` needs a blob result schema.                                               |
| `com.atproto.sync`                                                                                                          |       2 |   14 / 16 | `listHosts` and `getHostStatus` reference a named string definition. The generator requires object references there.                |
| [app.bsky](https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky)          |       0 |  50 / 132 | Both `getProfile` and `getTimeline` first fail on `displayName` with `maxGraphemes`. The 20 record Lexicons are outside this count. |

The [post schema](https://github.com/bluesky-social/bsky/blob/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky/feed/post.json) is a better milestone than a percentage. It exercises record keys, grapheme and UTF-8 byte limits, language tags, replies, facets, embeds and open unions. Generating every admin method would do little for those cases.

### Compatibility findings

- **The AppView now projects rich posts.** Adding only `langs: ["en"]` previously stopped ingestion. A regression test now follows signed posts with facets, an unknown embed, a reply, an invalid update and a labeled update across two restarts. The text-only view hides records carrying `labels` and removes stale rows when a replacement is unusable. Integrity and storage failures still stop the checkpoint. This is a projection of the fields needed by the demo. Full post schema generation remains open.
- **The new descriptors work with the stock PDS.** The reference probe checked the language extension on the snapshot and the collection-bound query. A single `Repo.applyWrites` request moved the record by deleting and creating under a new key. Both ordered result tags and the reread matched. The demo PDS still needs local batch staging.
- **The demo narrows the stream.** In a disposable official PDS test, `Sync.subscribeRepos` read identity, account, commit, sync and commit events. The final commit and record matched `getRepo`. The demo descriptor accepts only commit and info messages. Handling identity changes, account removal and resync requires consumer state transitions as well as decoding. See [synchronization](../protocol/synchronization.md).
- **Replay differs across providers.** The AppView requires its saved sequence and CID to be replayed. The [event stream spec](https://atproto.com/specs/event-stream) describes inclusive replay, while the [reference PDS range query](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src/sequencer/sequencer.ts#L106-L122) selects later sequences. Keep the local log replacement check. For external feeds, test both boundaries, conflicting duplicates and expired cursors. Track provider and endpoint separately from each DID's revision and head.
- **Fixture differences need interpretation.** The Effect schemas matched 470 of 479 syntax cases across nine formats and all 17 JSON object cases. Eight generic CID examples exceed the package's lowercase base32 DASL profile. The other difference was a 287-character NSID whose authority exceeds the [253-character limit](https://atproto.com/specs/nsid). In a separate comparison, `@atproto/lex-schema` 0.4.2 accepted two of those eight CIDs and the long NSID. Keep repository constraints strict. Decide separately whether a general Lexicon CID field should support other codecs.

## What to own and what to reuse

Use the [official Lex SDK](official-lex-sdk.md) as the TypeScript baseline and [Bluesky SDK](https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75/packages/sdk) for application behavior. The [official package inventory](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/README.md) groups the libraries by responsibility. Names without a scope in this table use `@atproto/`.

| Official packages and responsibilities                                                                                                                                      | Effect boundary and remaining work                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `syntax`, `did`, `identity` and the `@atproto-labs` resolvers parse identifiers, resolve handles and verify bindings.                                                       | Keep `Syntax`, `Tid` and `Identity.Resolver`. Add URI and language formats, record URI construction, DNS TXT lookup, cache expiry and forced refresh. Keep network policy in the resolver Layer. Use the [official resolver](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/identity) or guarded outbound transport for untrusted hosts. |
| `lex-data`, `lex-json`, `lex-cbor` and `car` handle data values, links, bytes and archives.                                                                                 | Keep `LexiconJson` wire validation, `LexCbor.from` and `Car`. Already using `lex-data` and `lex-cbor` 0.1.13. Add typed blob and strong references, JSON-to-native round trips and bounded CAR reading. Compare with the official codecs before adding custom conversions.                                                                                                                 |
| `lex`, `lex-installer`, `lex-resolver`, `lex-document`, `lex-builder` and `lex-schema` supply CLI, acquisition, validation, generation and runtime schemas.                 | Reuse installation and CID pinning for wider catalogs. Generate Effect Schema and XRPC values from reviewed inputs. Records, key rules and nested unions now work for supported fields. Add named scalar refs, constants, enums, defaults and lazy recursive refs. Keep unsupported nodes as located errors.                                                                               |
| `lex-rpc`, `lex-client`, `ws-client` and `lex-server` cover routing, transport, subscriptions, account helpers and handlers. The reference services also use `xrpc-server`. | Keep `Xrpc`, `XrpcBody`, `XrpcClient`, `XrpcGroup` and `XrpcServer`. Share descriptors and typed failures across both sides. Add typed proxy and labeler headers, response metadata such as repository revision, and a reconnect policy above single-socket streams.                                                                                                                       |
| `oauth-client` with browser, Node and Expo adapters, `oauth-provider`, `oauth-resolver`, `oauth-scopes`, `oauth-types` and the JWK packages implement authorization.        | Use the [agreed session API](../effect/oauth-client-api-design.md) around official clients. Keep `XrpcSession`, `RequireAccount`, `AccountVerifier` and `CurrentAccount`. The app supplies grant policy. Reuse discovery, PAR, PKCE, DPoP, refresh and verification. Give each session a single owner for refresh and replay.                                                              |
| `repo`, `crypto` and `car` implement block storage, Merkle Search Trees, signing, diffs and proofs.                                                                         | Keep remote CRUD and pagination in `Repo`. Keep `SignedRepo.Repository` as an optional adapter for local staged writes, verification and recovery. Add batch staging and a durable block store before large repositories. Reuse official signing, tree updates and proof verification.                                                                                                     |
| `sync` consumes the firehose, `tap` connects to a separate verified sync service and `@bsky/jetstream` consumes filtered JSON.                                              | Keep raw `Sync` descriptors independent of the processing strategy. Provide scoped streams and explicit checkpoint ownership. Use [Tap](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/tap) for a filtered backfill experiment. Use Jetstream where the application trusts decoded events. Keep raw CARs for independent verification.         |
| `@bsky/sdk` provides application Lexicons, actions, rich text and moderation. The [legacy Agent](official-legacy-api.md) uses `api`, `lexicon`, `xrpc` and `lex-cli`.       | Adapt official Bluesky actions where needed. Keep facets, preferences and moderation policy out of the protocol runtime. Avoid reproducing the Agent namespace, password session stack or a second CLI for resolving Lexicons.                                                                                                                                                             |
| `pds`, `bsky`, `bsync` and `ozone` are service implementations. `dev-env` and `dev-infra` support integration testing.                                                      | Run reference services for differential tests. Keep hosting, databases, sequencing, projections and operational policy in apps. Defer `space`, `lex-space`, STAR archives, chat and moderation administration until a consumer needs them.                                                                                                                                                 |

### Three reusable primitives

1. **Collection descriptor.** `Collection.make` binds the collection NSID, required record `$type`, record-key rule and schema. `Repo.collection` specializes five CRUD descriptors. Infer a key such as `self` for a profile or a TID for a post. Let CRUD, batch writes and projections share it. Check the collection, key and record together. Preserve caller-supplied codec requirements and open fields on edits. Use the [open union probe](../lexicon-open-union-probe.md) to reject invalid known variants while retaining future ones.
2. **Session-bound operations.** Expose account selection, login, callback, restore and sign-out through a scoped adapter. For proxied queries keep the verified PDS origin fixed and express the target as a service DID and fragment. Extend authenticated byte uploads with a replayable body factory or an explicit non-replayable error. Test nonce retry, cancellation and an ambiguous write outcome before retrying a mutation. The [OAuth experiment](../effect/oauth-reference-spike.md) showed that a late replacement token can stay valid after the cleanup deadline even though local sign-out succeeded.
3. **Checkpointed stream consumption.** Separate the upstream sequence, per-DID head and downstream sequence. Let the app persist its changes and checkpoint in one transaction. Bound queued work, serialize updates for one DID, and advance only past completed events. Handle `#identity` by refreshing bindings, `#account` by applying hosting status, and `#sync` by reconciling repository state. Distinguish verified, trusted and unverified inputs at the consumer boundary.

## How hard is each migration?

Difficulty rates the next useful deployment beyond the demo. Low means descriptor or adapter work, medium adds a new stateful boundary, and high requires durable recovery, trust decisions or operating an external service.

| Role        | Reuse now                                                                                                                                                                                               | Next milestone and acceptance test                                                                                                                                                                                                                  | Defer or delegate                                                                                                                                                                                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Client**  | Low for public reads and text CRUD. The browser already uses `oauth-client-browser` and IndexedDB.                                                                                                      | Medium for the reusable session and authenticated media. Restore an account, read a profile through the PDS proxy, upload an image, create a post and edit it without losing extra fields. Reject a stale CID.                                      | Keep official browser and Node clients, rich text and moderation. The current bound transport handles JSON and empty bodies only.                                                                                                                                                                                                |
| **PDS**     | Low for more read handlers. The demo has one account per process, loopback identity, in-memory issuer state and transactional SQLite snapshots.                                                         | High for a general host. Start with two DIDs on one PDS, isolated keys, per-account revisions and a single public sequence. Crash a mixed batch and verify one commit and event or neither. Then add blob finalization, cleanup and account events. | Use the [official PDS](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src) for public hosting, account lifecycle, PLC operations, migration, service authentication, proxying and abuse controls.                                                                          |
| **Relay**   | Medium for a private network. Two configured origin/DID pairs have independent cursors and verified recovery. Snapshots are buffered, with a 16 MiB recovery cap, 200 operations and a 2 MB diff limit. | High for federation. Handle many DIDs per host, key rotation, migration, retention gaps and slow consumers. Prove that one stalled host cannot block another and a failed proof cannot advance its checkpoint.                                      | Use [Indigo Relay](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/relay) for public aggregation. The TypeScript `sync` package is a consumer. Host admission, rate limits, durable fan-out and operations remain service work.                                                       |
| **AppView** | Low for another projection on a trusted local feed. It trusts Relay verification, reads record blocks and serves `com.example.appview.getTimeline`.                                                     | Medium for a public, narrow index. Backfill, join live events, tolerate richer posts, remove deactivated content and rebuild to the same result after replay. Test replacement logs and deduplicate by source and record version.                   | High for Bluesky parity. Use existing Bluesky views for personalized feeds, graph hydration, moderation and search. The [open implementation](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/bsky/src) includes a test data plane. Bluesky's production data plane is private. |

## Package decision and order of work

The current root already serves all four apps. Its runtime dependencies are two small-purpose Lex libraries, with Effect as a peer and `@atproto/repo` loaded only by the signed repository Layer. OAuth dependencies live in the apps. A package per role would introduce version coordination across shared descriptors without isolating much additional code.

1. **Keep the root stable.** Import from `effect-atproto` in 0.1.0. Add explicit subpaths such as `effect-atproto/Repo`, `/Sync` and `/XrpcClient` as consumers need them. Re-export the same values and service identifiers. Keep `@repo/domain` private for demo policy. Test the packed root with and without the optional backend and bundle the browser client without it.
2. **Extract tooling first when another project generates its own Lexicons.** A proposed `@effect-atproto/codegen` can depend on installer and document tooling at build time. Generated modules should import public runtime entry points. Today's generator emits relative imports into the package itself.
3. **Split by dependencies when justified.** A proposed `@effect-atproto/core` would own syntax, wire data and descriptors. Client and server modules would depend on core. A repository backend could own `@atproto/repo` if its peer versions or runtime needs diverge. OAuth browser and Node adapters can ship independently when reused. Keep Bluesky bindings separate if generated volume or release cadence warrants it. Retain `effect-atproto` as a compatibility entry. Measure browser bundles, clean installs and declaration size before taking on multiple releases.

**Suggested delivery order.** First add `resolveHandle`, `describeRepo`, `getLatestCommit`, `getRepoStatus`, `listRepos` and `getBlob` with official response fixtures. Extend the current projection with external replay handling. Add blob schemas, authenticated upload and local batch staging. Finally expand the private Relay and PDS using the restart and migration tests above. Skip deprecated `getHead` and `getCheckout`.

## Release roadmap

The [0.1.0 tracker](https://github.com/lloydrichards/proj_effect-atproto/issues/31) links the proposed APIs, research and acceptance tests. Keep the package and the hosted demo on separate tracks.

| Stage                  | Exit criteria                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current session        | Review the collection and record API (#20), nested unions (#21) and rich post ingestion (#22). Retain the stock PDS probe and standalone generation checks.                                                                                                                           |
| Package candidate      | Exercise both directions with an independent client and PDS (#23), document limitations and test clean installs with and without repository support. Use a reviewed Changesets release PR for 0.1.0 (#25).                                                                            |
| Demo staging           | Package the two private PDSes, Relay, AppView and frontend for [Coolify Compose](https://coolify.io/docs/applications/builds/docker-compose) (#24). Expose a read-only viewer, keep presenter writes private, persist independent keys and stores, and rehearse restart and rollback. |
| Community presentation | Install the published package, define a collection and trace a write through verification and indexing. Rehearse stale writes and a reconnect with a redacted offline fallback (#26).                                                                                                 |
| Follow-up              | Add discovery reads (#32), lifecycle and external replay (#27), session adapters (#28), local batch writes and media (#29), reusable tooling (#30) and durable multi-account hosting (#33).                                                                                           |

## Reproduce the assessment

Use the reference instructions in the root contributor guide. The checkouts used here were [atproto c359beb](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff), [bsky 54361bc](https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75), [indigo 1d18feb](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92) and [interop fixtures 056e574](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b). The workspace pins [repo 0.12.2](https://github.com/bluesky-social/atproto/tree/5f7d2bfb9a7e1eb7f48f13e11867163a8d627498/packages/repo). The scanned branch has 0.13.0, which adds `BlobStore.deleteAll`. Keep version upgrades separate from the API port.

Run from the workspace root after setup. The first command uses the local atproto, bsky and interop checkouts. It prints per-operation results and the first failure location, fixture differences and structural drift. It leaves generated files untouched. The last two commands use the installed experimental dependencies and disposable loopback PDS accounts.

```sh
bun experiments/sdk-coverage.mjs
bun run test
npm run --prefix experiments/oauth-reference probe:sync
npm run --prefix experiments/oauth-reference probe
```

The workspace suite and the reference probes passed. The two opt-in telemetry checks were skipped. These checks exercise local interoperability. Public federation, production load, every generated operation's wire behavior and full Bluesky feature parity remain untested.
