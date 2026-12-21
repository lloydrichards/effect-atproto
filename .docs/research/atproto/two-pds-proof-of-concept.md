---
type: Design
title: Two-PDS proof of concept
description: Prove that posts from two Effect PDSes reach one Effect UI timeline through an Effect Relay and AppView.
status: draft
tags: [atproto, effect, pds, relay, appview]
sources:
  - id: stack
    resource: https://atproto.com/guides/the-at-stack
    title: The AT Stack
  - id: repository
    resource: https://atproto.com/specs/repository
    title: AT Protocol Repository specification
  - id: sync
    resource: https://atproto.com/specs/sync
    title: AT Protocol Sync specification
  - id: ui
    resource: https://effect.website/blog/effect-ui
    title: Effect UI in Effect 4.2
  - id: pds-entry
    resource: ../../../apps/pds/src/index.ts
    title: Loopback PDS with a pre-provisioned account
  - id: pds-store
    resource: ../../../apps/pds/src/pds/Repository.ts
    title: SQLite repository head and event transaction
  - id: pds-tests
    resource: ../../../apps/pds/test/Pds.test.ts
    title: Two PDS instances with signed commit replay and restart checks
  - id: pds-guide
    resource: ../../../apps/pds/README.md#enable-protected-writes-and-public-repo-events
    title: Run the first PDS slice
  - id: relay-store
    resource: ../../../apps/relay/src/Store.ts
    title: Relay checkpoints and combined event sequence
  - id: relay-verification
    resource: ../../../apps/relay/src/Verify.ts
    title: Signed CAR diff and repository continuity verification
  - id: relay-tests
    resource: ../../../apps/relay/test/Relay.test.ts
    title: Two-upstream reconnect, Relay restart, and verification tests
  - id: relay-guide
    resource: ../../../apps/relay/README.md#enable-the-public-repo-stream
    title: Run the local Relay
  - id: appview-store
    resource: ../../../apps/appview/src/Store.ts
    title: AppView timeline index and Relay checkpoint
  - id: appview-ingestion
    resource: ../../../apps/appview/src/AppView.ts
    title: AppView worker and inclusive cursor replay
  - id: appview-projection
    resource: ../../../apps/appview/src/Projection.ts
    title: AppView post extraction from the Relay's CAR diff
  - id: appview-contract
    resource: ../../../packages/domain/src/Timeline.ts
    title: Public AppView timeline contract
  - id: appview-tests
    resource: ../../../apps/appview/test/AppView.test.ts
    title: Two-PDS timeline, AppView restart, and index rollback checks
  - id: browser-composer
    resource: ../../../apps/client/src/Composer.ts
    title: Effect UI account selection and sign-in commands
  - id: browser-oauth
    resource: ../../../apps/client/src/BrowserLogin.ts
    title: Handle discovery and browser OAuth sessions
  - id: local-issuer
    resource: ../../../apps/pds/src/pds/LocalOAuth.ts
    title: Official OAuth provider and Effect account verifier
  - id: issuer-store
    resource: ../../../apps/pds/src/pds/OAuthStore.ts
    title: Process-local authorization and token state
  - id: oauth-profile
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth profile and loopback client metadata
  - id: browser-timeline
    resource: ../../../apps/client/src/Timeline.ts
    title: Effect UI query against the AppView
  - id: browser-http
    resource: ../../../apps/client/src/services.ts
    title: Browser XRPC request settings
  - id: browser-test
    resource: ../../../apps/client/test/TwoPds.test.ts
    title: Chromium test across the entire local stack
  - id: browser-guide
    resource: ../../../apps/client/README.md
    title: Run the browser demo
  - id: post-contract
    resource: ../../../packages/domain/src/Post.ts
    title: Repository procedures and collection scope
  - id: relay-worker
    resource: ../../../apps/relay/src/Relay.ts
    title: Upstream gap detection and snapshot reconciliation
  - id: viewer
    resource: ../../../tools/demo/viewer.mjs
    title: Static viewer and same-origin timeline gateway
  - id: flow
    resource: ../../../apps/client/src/PostFlow.ts
    title: Interactive service diagram and demo accounts
  - id: compose
    resource: ../../agents/compose.md
    title: Local read-only showcase and private presenter
  - id: staging
    resource: ../../agents/coolify.md
    title: Coolify isolation, smoke checks and recovery
---

# Two-PDS proof of concept

Two independent Personal Data Servers (PDSes) feed one Effect UI timeline. Each runs the same code with a separate origin, account DID, signing key and SQLite repository. Use the [local composer](#browser-implementation-slice) to sign in and write, or the [read-only showcase](#read-only-showcase) to follow the same data path as a visitor.[^stack][^repository][^ui]

## Where the data goes

```mermaid
flowchart LR
    UI["Effect UI"] -->|Publish as one account| A["Effect PDS A"]
    UI -->|Publish as the other account| B["Effect PDS B"]
    A -->|Repository events| Relay["Effect Relay"]
    B -->|Repository events| Relay
    Relay -->|Combined stream| View["Effect AppView"]
    UI -->|Read timeline| View
```

| Component          | Job in the demo                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Effect UI**      | Choose a test account, publish a text post to that account's PDS, and load the timeline from the AppView. The UI can show that the PDS accepted a post while the AppView is still indexing it.                                       |
| **Effect PDS**     | Authorize a write to the account's repository, store an `app.bsky.feed.post` record, sign the repository update, and publish it on `com.atproto.sync.subscribeRepos`.                                                                |
| **Effect Relay**   | Subscribe to two configured PDS origins, verify repository updates, and publish both sources on one `subscribeRepos` stream. Track a resume position for each upstream and give downstream consumers a cursor in the Relay's stream. |
| **Effect AppView** | Read the Relay's stream, store the posts by AT URI, and serve one timeline query with the post text, author identity, and creation time.                                                                                             |

The apps share XRPC descriptors, repository codecs and verification services. The [SDK coverage report](sdks/effect-coverage.md) distinguishes the implemented modules from the proposals in the [Effect SDK design map](effect-sdk-map.md).[^repository][^sync]

## What to demonstrate

1. Publish one post from each account through the frontend. Each write reaches the PDS configured for that account and returns the record's AT URI.
2. Read the timeline from the AppView. It contains both records with the matching author and AT URI. The AppView learns about both posts from the Relay's stream.
3. Disconnect the Relay from one PDS, publish another post there, and reconnect within the replay window. The missed post reaches the timeline once. Events from the other PDS can continue while the first connection is down.[^sync]

## Scope of the first demo

Use two pre-provisioned test accounts, two configured Relay upstreams, one public post collection, and one timeline. Text posts exercise the complete write and read paths. Public federation, account signup and migration, media, moderation, and compatibility with existing Bluesky clients belong to later milestones.

The [research questions](research-questions.md#research-for-the-two-pds-demo) cover public identity resolution, interoperability and recovery beyond the demo.

Use the [interactive stack walkthrough](stack-walkthrough.md) to practice the publish, index, and reconnect flow with simulated records. Run the [browser implementation slice](#browser-implementation-slice) to see those handoffs on the local stack.

## First implementation slice

Each PDS authorizes `com.atproto.repo.createRecord`, `putRecord` and `deleteRecord` for its own account and checks the grant for each action. Browser writes use OAuth on loopback. The private presenter uses a bearer token inside the deployment. An edit or deletion can pass the current CID in `swapRecord` to reject a stale write with `InvalidSwap`. [Authenticated subscriptions](effect/oauth-client-api-design.md#deferred-authenticated-subscriptions) remain deferred.[^pds-entry][^post-contract][^pds-guide]

The PDS signs the repo update and saves a CAR snapshot for the head and a CAR diff for the public `#commit` event. The head update and event append commit together. The public `com.atproto.sync.subscribeRepos` stream reads committed rows in sequence order for both replay and live delivery. Cursors belong to each PDS. Opening without a cursor follows new commits, and reconnecting with a cursor in range includes its boundary event.[^pds-store][^sync]

The integration tests run the actual Bun HTTP and WebSocket routes on two ports. They exercise unauthorized writes, verify the signed diffs and record contents, and reopen SQLite before resuming from a cursor. Run them with `bun run --cwd apps/pds test`.[^pds-tests][^pds-guide]

## Relay implementation slice

The Relay follows two configured PDS origins. Each source has a DID and either a pinned public key or a key resolved from the DID document. The verifier checks the signature, commit CID, revision, previous repository state and advertised record operations against the CAR diff.[^sync][^relay-verification][^relay-guide]

Each accepted event updates that origin's cursor and verified snapshot in the same SQLite transaction that appends an event with a new Relay sequence number. An identical replay at the upstream boundary leaves the combined stream unchanged.[^relay-store]

A gap in the commit chain or an `OutdatedCursor` can trigger recovery through `com.atproto.sync.getRepo`. The Relay verifies the snapshot and derives the net record changes since the saved head. If the export is ahead of the stream, it waits for a matching commit CID and revision before saving a cursor. This recovers the current records without reconstructing every intermediate edit. Invalid proofs stop that source at its last verified checkpoint.[^relay-worker][^relay-guide]

The tests run two real PDS servers and the Relay. They disconnect each upstream in turn while the other continues, check the resume cursor sent to each origin, and restart the Relay to verify that both upstream checkpoints and the downstream log survive. They also reject the wrong signing key and a record operation that does not match the signed diff. Run `bun run --cwd apps/relay test`.[^relay-tests][^relay-guide]

## AppView implementation slice

The AppView reads the Relay's verified stream. For a create or update, it loads the record block by CID and extracts the text and timestamp. Posts can carry additional fields such as languages, replies and embeds. Deletes, blank text, labeled records and edits that no longer decode as displayable posts remove any previous entry at that AT URI. The index changes and Relay checkpoint commit in one SQLite transaction.[^appview-projection][^appview-store]

On restart the worker requests its saved Relay sequence. It checks the replayed sequence and commit CID before skipping that already indexed event. Missing blocks, corrupt commits and storage failures leave the checkpoint unchanged. If the Relay no longer retains the boundary or returns a different commit there, ingestion stops and readers can still query the saved index. The Relay's upstream snapshot recovery does not rebuild an AppView index.[^sync][^appview-ingestion][^appview-projection]

The demo query `com.example.appview.getTimeline` returns AT URI, CID, author DID, text and creation time. It orders posts newest first, breaking ties by ascending AT URI. Pass the returned `cursor` with the next request to fetch older posts. This pagination cursor is independent of the Relay sequence used for ingestion.[^appview-contract][^appview-store]

The integration test writes a post to each PDS, checks both on the timeline, stops the AppView, and publishes a third post while it is down. It restarts the AppView against the same SQLite file and verifies that it requests the saved cursor and returns exactly three posts. A second test forces a database error after the first post in a batch and verifies that both the post and checkpoint roll back. Run `bun run --cwd apps/appview test`.[^appview-tests]

## Browser implementation slice

The Effect UI account picker offers `alice.test` and `bob.test`. Sign-in starts with `com.atproto.identity.resolveHandle` on the configured local lookup service. It returns a DID. The browser OAuth client reads that DID's document, checks that the document claims the same handle, and follows its PDS service URL. The PDS's protected-resource metadata identifies which issuer to use. These loopback test accounts each use a port-qualified root `did:web:localhost` DID.[^browser-composer][^browser-oauth][^local-issuer][^oauth-profile]

The official provider hosts sign-in and consent on a separate loopback port. The browser exchanges the code using PKCE and requests `atproto` and `repo:app.bsky.feed.post`. The official browser client saves sessions in IndexedDB and supplies the DPoP token and proof. The issuer and resource verifier run in the PDS process. The verifier checks the proof and audience and passes the account DID and scopes to `RequireAccount`. The browser sends the CID it read when editing or deleting a post.[^browser-oauth][^local-issuer][^oauth-profile][^post-contract]

The PDS allows `Authorization`, `DPoP`, and `Content-Type` from the configured frontend origin, and exposes `DPoP-Nonce` and `WWW-Authenticate` to the browser. The client keeps cookies out of XRPC calls and disables distributed trace headers there. The AppView timeline polls separately and shows a post after the Relay and AppView have processed its event.[^browser-http][^local-issuer][^browser-timeline]

The Chromium test follows handle lookup, DID document fetch, pushed authorization, issuer sign-in and consent, and token exchange for each account. It confirms that both writes use DPoP at the account's PDS and both posts appear under their authors' DIDs in the AppView. It also restores Alice's saved session when switching back from Bob and reloading the page. The issuers keep authorization and token state in memory, so an issuer restart requires signing in again. Production identity resolution and durable OAuth storage remain open. Run `bun run --cwd apps/client test` after installing Chromium.[^browser-test][^issuer-store][^browser-guide]

## Read-only showcase

Compose builds the frontend with `VITE_READ_ONLY=1`. The viewer serves the UI, a health check and a same-origin timeline query. It skips browser sign-in and the composer. Only the viewer joins the public proxy network on Coolify. The presenter runs inside a PDS container, so visitors never need write credentials.[^viewer][^compose][^staging]

Select Alice, Bob, Relay or AppView to open the source for that step. The diagram illustrates the connections. The posts below it come from the running index. Expand **Inspect record** during a presenter edit. The AT URI stays fixed while the CID changes. The inspector keeps focus and the previous data if a poll fails.[^flow][^browser-timeline][^browser-guide]

The default Chromium suite exercises a temporary viewer build with controlled timeline responses. The opt-in HTTPS test checks the running gateway. A presenter smoke test checks the complete path by creating, editing and deleting records through the private stack.[^browser-test][^compose]

[^stack]: [The AT Stack](https://atproto.com/guides/the-at-stack).

[^repository]: [AT Protocol Repository specification](https://atproto.com/specs/repository).

[^sync]: [AT Protocol Sync specification](https://atproto.com/specs/sync).

[^ui]: [Effect UI in Effect 4.2](https://effect.website/blog/effect-ui).

[^pds-entry]: Startup configuration, loopback binding, and scoped runtime layers.

[^pds-store]: Signed snapshots, conditional head update, and committed-event replay.

[^pds-tests]: Loopback integration tests with independent sequences, CAR verification, and restart replay.

[^pds-guide]: Environment configuration and manual startup commands.

[^relay-store]: One transaction commits the upstream checkpoint and Relay event.

[^relay-verification]: Verification of the CAR, configured signer, previous head, and event claims.

[^relay-tests]: Independent WebSocket resumption and persisted combined replay assertions.

[^relay-guide]: Local source bindings and public stream configuration.

[^appview-store]: Timeline rows keyed by AT URI and updated atomically with the Relay cursor.

[^appview-ingestion]: Reconnects from the saved cursor and handles the replayed boundary event.

[^appview-projection]: Maps verified creates, updates and deletes to visible posts and removals.

[^appview-contract]: Shared schema for the demo's public timeline query and response.

[^appview-tests]: Loopback timeline integration test and SQLite transaction failure test.

[^browser-composer]: Effect UI account selection and sign-in, session restoration, and publishing commands.

[^browser-timeline]: Effect UI polling query and rendering of the AppView response.

[^browser-http]: Browser fetch settings for trace propagation, cookies, and redirects.

[^browser-test]: Real browser test for both issuer logins, DPoP writes, timeline entries, and session restoration.

[^browser-guide]: Local browser configuration, sign-in steps, and test commands.

[^browser-oauth]: Official browser OAuth client and its Effect XRPC transport adapter.

[^local-issuer]: Loopback DID and OAuth metadata, provider configuration, and request verification.

[^issuer-store]: The demo's process-local state for devices, pending authorizations, and issued tokens.

[^oauth-profile]: [AT Protocol OAuth profile](https://atproto.com/specs/oauth).

[^post-contract]: Collection grants and record write preconditions.

[^relay-worker]: Matching a verified snapshot to the upstream event before advancing the checkpoint.

[^viewer]: Viewer route allowlist and timeline forwarding.

[^flow]: Service explanations, source links and demo author identities.

[^compose]: Presenter commands and gateway checks.

[^staging]: Proxy isolation and verification on Coolify.
