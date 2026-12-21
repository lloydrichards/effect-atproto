---
type: Explanation
title: AT Protocol for frontend engineers
description: Follow a Bluesky post through the network and see what an Effect client would need to do.
tags: [atproto, introduction, effect]
sources:
  - id: overview
    resource: https://atproto.com/guides/overview
    title: AT Protocol overview
  - id: protocol
    resource: https://atproto.com/specs/atp
    title: AT Protocol specification overview
  - id: accounts
    resource: https://atproto.com/specs/account
    title: Accounts specification
  - id: uri
    resource: https://atproto.com/specs/at-uri-scheme
    title: AT URI scheme
  - id: data-model
    resource: https://atproto.com/specs/data-model
    title: AT Protocol data model
  - id: post
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/lexicons/app/bsky/feed/post.json
    title: Bluesky post Lexicon
  - id: create
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/repo/createRecord.json
    title: Record creation Lexicon
  - id: read
    resource: https://atproto.com/guides/reading-data#unauthenticated-reads
    title: Reading public AT Protocol data
  - id: profile
    resource: https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=bsky.app
    title: Bluesky's public profile response
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: XRPC specification
  - id: oauth
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth specification
  - id: blob
    resource: https://atproto.com/specs/blob
    title: Blob specification
  - id: sync
    resource: https://atproto.com/specs/sync
    title: Synchronization specification
  - id: jetstream
    resource: https://bsky.network/docs/jetstream/
    title: Jetstream documentation
  - id: effect
    resource: https://github.com/Effect-TS/effect/blob/effect%404.2.0/LLMS.md
    title: Effect 4.2.0 reference guide
---

# AT Protocol for frontend engineers

The Authenticated Transfer Protocol, or AT Protocol, is a set of rules that lets social apps share accounts and data. People on different hosts can interact in apps that understand the same record types. Bluesky is one of those apps. You can build a separate web app that reads public Bluesky posts and, with a user's permission, publishes a post to their account.[^overview][^protocol]

## An account has a name and a host

Say Ana's handle is `ana.example.com`. A **handle** is the name people type. The account also has a **DID**, short for decentralized identifier. Use the DID as the account ID in your app because Ana can change her handle and keep the same DID. A DID document tells software where her account is hosted and contains a public key that can verify her repository.[^overview][^accounts]

Ana's host is her **Personal Data Server**, or **PDS**. It stores her records and accepts authorized changes. If Ana moves to a new PDS and keeps her DID, an app resolving the DID can find the new host. The move still needs a copy of the data and permission to update the account's identity. The [identity](protocol/identity.md) and [account migration](protocol/accounts-and-migration.md) notes explain both parts.[^overview][^accounts]

## A post lives in the author's repository

An account's public **repository** is its collection of public records. A record is a structured object, such as a post, a like, or a follow. A **Lexicon** is a published schema that gives a record type or API operation a name and defines its shape. Bluesky's post Lexicon is `app.bsky.feed.post`. Its name is an **NSID**, or namespaced identifier, written in a form similar to a domain name in reverse.[^overview][^protocol][^post]

Here is a text-only post record. The `$type` field identifies its Lexicon.[^post]

```json
{
  "$type": "app.bsky.feed.post",
  "text": "The park is finally open again.",
  "createdAt": "2026-12-17T09:15:00Z"
}
```

The PDS stores the post in the `app.bsky.feed.post` collection under a **record key**. You can refer to that location with an **AT URI**. In this example the DID identifies Ana's repository, the collection identifies the record type, and the final segment identifies the post within that collection.[^uri][^post]

```text
at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3jzfcijpj2z2a
```

A **CID**, short for content identifier, identifies the bytes of a particular version. If Ana edits the post at the same AT URI, the new version has a different CID. A signed repository **commit** identifies a version of the whole repository. Software that verifies copies can check the signature and confirm which record belonged to that version.[^uri][^protocol]

The frontend usually sees JSON. Repositories use a defined form of **CBOR**, a binary format, so different software can agree on the bytes to hash or sign. See [Lexicon and the data model](protocol/lexicon-and-data-model.md) and [how repositories are stored](protocol/repositories.md).[^data-model]

## Publishing a post and reading a feed

When Ana publishes, the app sends a POST to `/xrpc/com.atproto.repo.createRecord` on her PDS. The request contains her account ID, the collection name, and the post record. The response includes the post's AT URI and CID. **XRPC** is the AT Protocol convention for these HTTP calls. An operation's Lexicon name goes after `/xrpc/`. Queries use GET and procedures use POST.[^create][^xrpc]

If Ana adds an image, the app uploads the file to her PDS first. The upload returns a **blob reference** with the file's CID, media type, and size. The post record holds that reference, and the server stores the image bytes separately.[^blob]

Other services can subscribe to repository updates. A **Relay** collects updates from many PDSs and publishes them as a stream. An **AppView** uses the updates to build an index for a particular app. The index lets the AppView search across accounts and combine a post with its author's profile and like count. Since the AppView processes updates separately, a post can take time to appear in a feed after the PDS saves it.[^overview][^sync]

```mermaid
flowchart LR
    App["Your frontend"] -->|Publish a post| PDS["Ana's PDS"]
    PDS -->|Repository updates| Relay["Relay"]
    Relay -->|Stream of updates| View["Bluesky AppView"]
    App -->|Read a public profile or feed| View
```

A public profile read can go directly to the Bluesky AppView. The example below returns JSON with fields such as `did`, `handle`, and `displayName`. The host identifies the service answering the request. The `actor` parameter identifies the account you want to see.[^read][^profile]

```http
GET https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=bsky.app
```

The [interactive profile walkthrough](profile-walkthrough.md) lets you run this request with `fetch` and Effect and compare how each version handles a bad response. The [PDS post walkthrough](pds-walkthrough.md) resolves an account’s host and reads a record from its repository.

For signed-in actions, **OAuth** lets Ana grant the app access to selected parts of her account. The app uses a token at her PDS. AT Protocol also requires a fresh **DPoP proof**, a signed value that shows the caller holds the key linked to the token. The PDS can forward signed-in requests to other services, such as an AppView. The [OAuth](protocol/oauth.md) and [network services](protocol/network-services.md) notes explain which server receives each request.[^oauth][^xrpc]

## Feeds, moderation, and limited audiences

- A **feed generator** chooses and orders posts. An AppView can use those choices to assemble a feed for display. For example, a feed generator could select posts about public parks.
- A **labeler** adds annotations to accounts or records, such as a content warning. An app can use labels, preferences, and its own policies to show, warn about, or hide content. Hosting services can also limit distribution.
- **Spaces** support data with a defined audience, such as drafts or group discussions. They have their own access rules and method for synchronizing changes. See [Spaces](protocol/spaces.md).

See [network services](protocol/network-services.md) for the feed and moderation roles.

## What an Effect client would do

For a profile screen, the client builds an XRPC request and sends it with Effect's `HttpClient`. The Lexicon supplies the expected fields. Effect's `Schema` checks the JSON the server actually returns. Your UI can distinguish a loaded profile, a failed network request, and a response that fails validation.[^effect][^xrpc]

A signed-in composer needs more. It needs to find the user's PDS, keep track of the OAuth session, upload media, and create the record. An Effect session service could wrap an existing AT Protocol OAuth library. It would give the app one place to manage token refresh and add authorization to requests at the correct host. See the [TypeScript SDK comparison](sdks/sdk-comparison.md).

An upload can use Effect's `Stream` to send bytes as they become available. The [streaming comparison](effect/xrpc-streaming.md) checks what happens when the caller cancels. The [session experiments](effect/xrpc-oauth-replay.md) show why a read can often retry after a lost response, while a failed write may already have taken effect. [Nonce and rotation fixtures](effect/xrpc-oauth-resilience.md) cover retries that ask for a new proof and cases where saving replacement tokens fails.[^effect]

If you build your own feed index, your code listens to a stream of updates and tracks a **cursor**, the position where it can resume after a disconnect. **Jetstream** offers filtered JSON events for consumers that trust the service providing them. A mirror that verifies its own copy uses repository exports and the original **firehose**, the stream of repository changes. That work needs binary decoding, content checks, and signature verification. See [synchronization](protocol/synchronization.md).[^sync][^jetstream]

Use the [interactive lessons](stack-walkthrough.md) to simulate a disconnect and replay. To try the running stack, [publish from the local composer](two-pds-proof-of-concept.md#browser-implementation-slice) or [inspect a record in the read-only viewer](two-pds-proof-of-concept.md#read-only-showcase). The [Effect SDK design map](effect-sdk-map.md) describes shared client, identity, session, and sync code.

[^overview]: [AT Protocol overview](https://atproto.com/guides/overview)

[^protocol]: [AT Protocol specification overview](https://atproto.com/specs/atp)

[^accounts]: [Accounts specification](https://atproto.com/specs/account)

[^uri]: [AT URI scheme](https://atproto.com/specs/at-uri-scheme)

[^data-model]: [AT Protocol data model](https://atproto.com/specs/data-model)

[^post]: [Bluesky post Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/lexicons/app/bsky/feed/post.json)

[^create]: [Record creation Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/repo/createRecord.json)

[^read]: [Reading public AT Protocol data](https://atproto.com/guides/reading-data#unauthenticated-reads)

[^profile]: [Bluesky's public profile response](https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=bsky.app)

[^xrpc]: [XRPC specification](https://atproto.com/specs/xrpc)

[^oauth]: [AT Protocol OAuth specification](https://atproto.com/specs/oauth)

[^blob]: [Blob specification](https://atproto.com/specs/blob)

[^sync]: [Synchronization specification](https://atproto.com/specs/sync)

[^jetstream]: [Jetstream documentation](https://bsky.network/docs/jetstream/)

[^effect]: [Effect 4.2.0 reference guide](https://github.com/Effect-TS/effect/blob/effect%404.2.0/LLMS.md)
