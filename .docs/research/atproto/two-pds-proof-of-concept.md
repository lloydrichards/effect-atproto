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

[^stack]: [The AT Stack](https://atproto.com/guides/the-at-stack).

[^repository]: [AT Protocol Repository specification](https://atproto.com/specs/repository).

[^sync]: [AT Protocol Sync specification](https://atproto.com/specs/sync).

[^ui]: [Effect UI in Effect 4.2](https://effect.website/blog/effect-ui).
