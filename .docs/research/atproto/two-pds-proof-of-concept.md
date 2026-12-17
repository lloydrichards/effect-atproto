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
---

# Two-PDS proof of concept

Build an Effect-first AT Protocol stack. The first demo succeeds when two people on different Personal Data Servers (PDSes) publish a text post each and both posts appear in one timeline in `effect/ui`. The PDSes run the same code with separate origins, account data, and signing keys. Each test account has its own DID and repository.[^stack][^repository][^ui]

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

| Component          | Job in the demo                                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Effect UI**      | Choose a test account, publish a text post to that account's PDS, and load the timeline from the AppView. The UI can show that the PDS accepted a post while the AppView is still indexing it.                                              |
| **Effect PDS**     | Authorize a write to the account's repository, store an `app.bsky.feed.post` record, sign the repository update, and publish it on `com.atproto.sync.subscribeRepos`. Serve a direct `getRecord` read and a repository export for recovery. |
| **Effect Relay**   | Subscribe to two configured PDS origins, verify repository updates, and publish both sources on one `subscribeRepos` stream. Track a resume position for each upstream and give downstream consumers a cursor in the Relay's stream.        |
| **Effect AppView** | Read the Relay's stream, store the posts by AT URI, and serve one timeline query with the post text, author identity, and creation time.                                                                                                    |

XRPC and Lexicon handling, identity resolution, and repository codecs are candidates for shared code. The [Effect SDK design map](effect-sdk-map.md) describes experiments at those boundaries. Effect can manage services, request handling, and stream lifetimes while using compatible libraries for signing and binary formats.[^repository][^sync]

## What to demonstrate

1. Publish one post from each account through the frontend. Each write reaches the PDS named by that account's DID document. A direct read from the same PDS returns the record at its AT URI.
2. Read the timeline from the AppView. It contains both records with the matching author and AT URI. The AppView learns about both posts from the Relay's stream.
3. Disconnect the Relay from one PDS, publish another post there, and reconnect within the replay window. The missed post reaches the timeline once. Events from the other PDS can continue while the first connection is down.[^sync]

## Scope of the first demo

Use two pre-provisioned test accounts, two configured Relay upstreams, one public post collection, and one timeline. Text posts exercise the complete write and read paths. Public federation, account signup and migration, media, moderation, and compatibility with existing Bluesky clients belong to later milestones.

The [research questions](research-questions.md#research-for-the-two-pds-demo) cover how to provision identity and authorize the first writes, produce verifiable repository commits, serve and resume streams, update the feed index, and run the browser flow. They also state what evidence would support each choice.

Use the [interactive stack walkthrough](stack-walkthrough.md) to practice the publish, index, and reconnect flow with simulated records before implementing the demo.

## First implementation slice

Run two instances of the same Effect PDS, each bound to loopback with its own DID, test write token, signing key, port, and SQLite file. `com.atproto.repo.createRecord` uses `RequireAccount` and checks the caller's DID and create grant before signing a text post. The token comes from a pre-provisioned local verifier. Browser OAuth and [authenticated subscriptions](effect/oauth-client-api-design.md#deferred-authenticated-subscriptions) are deferred.[^pds-entry]

The PDS signs the repo update and saves a CAR snapshot for the head and a CAR diff for the public `#commit` event. The head update and event append commit together. The public `com.atproto.sync.subscribeRepos` stream reads committed rows in sequence order for both replay and live delivery. Cursors belong to each PDS. Opening without a cursor follows new commits, and reconnecting with a cursor in range includes its boundary event.[^pds-store][^sync]

The integration tests run the actual Bun HTTP and WebSocket routes on two ports. They exercise unauthorized writes, verify the signed diffs and record contents, and reopen SQLite before resuming from a cursor. Run them with `bun run --cwd apps/pds test`. The next slice can consume and verify both feeds in the Relay.[^pds-tests][^pds-guide]

[^stack]: [The AT Stack](https://atproto.com/guides/the-at-stack).

[^repository]: [AT Protocol Repository specification](https://atproto.com/specs/repository).

[^sync]: [AT Protocol Sync specification](https://atproto.com/specs/sync).

[^ui]: [Effect UI in Effect 4.2](https://effect.website/blog/effect-ui).

[^pds-entry]: Startup configuration, loopback binding, and scoped runtime layers.

[^pds-store]: Signed snapshots, conditional head update, and committed-event replay.

[^pds-tests]: Loopback integration tests with independent sequences, CAR verification, and restart replay.

[^pds-guide]: Environment configuration and manual startup commands.
