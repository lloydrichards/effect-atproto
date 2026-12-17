---
type: Tutorial
title: Read a public post from its PDS
description: Resolve a Bluesky handle to its DID and Personal Data Server, then read a post with native Fetch and Effect.
tags: [atproto, identity, pds, xrpc, effect, tutorial]
sources:
  - id: handle
    resource: https://atproto.com/specs/handle
    title: AT Protocol handle specification
  - id: did
    resource: https://atproto.com/specs/did
    title: AT Protocol DID specification
  - id: reads
    resource: https://atproto.com/guides/reading-data
    title: AT Protocol guide to reading data
  - id: list
    resource: https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/listRecords.json
    title: listRecords Lexicon
  - id: record
    resource: https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/getRecord.json
    title: getRecord Lexicon
  - id: appview
    resource: https://github.com/bluesky-social/atproto/blob/main/lexicons/app/bsky/feed/defs.json
    title: Bluesky AppView post view shape
  - id: report
    resource: ../../../experiments/pds-walkthrough/report.html
    title: Interactive PDS walkthrough source
  - id: fetch
    resource: ../../../experiments/pds-walkthrough/fetch-post.ts
    title: Runnable Fetch example
  - id: effect
    resource: ../../../experiments/pds-walkthrough/effect-post.ts
    title: Runnable Effect example
---

# Read a public post from its PDS

Start with `bsky.app` and fetch one post directly from the account’s Personal Data Server (PDS). The [profile walkthrough](profile-walkthrough.md) makes one request to Bluesky’s AppView. This lesson traces the requests that find and read the stored record.[^reads]

## Open the walkthrough

Install the workspace dependencies if you have a fresh checkout. From the repository root, build the standalone report.[^report]

```sh
bun run experiments/pds-walkthrough/build.ts
```

Open `experiments/pds-walkthrough/dist/pds-walkthrough.html` in a browser. The saved example works offline. To try another account, choose **Live endpoints** and enter its handle. A live read needs browser access to each endpoint, including the account’s PDS.[^report]

## Follow a handle to a record

1. Select **Run Fetch**. The first request uses `com.atproto.identity.resolveHandle` on Bluesky’s public host. The result identifies the account by DID, which stays with the account when its handle changes.[^handle][^reads]
2. Select **Find the PDS**. The second request reads the DID document. A `did:plc` uses the PLC directory. A hostname-level `did:web` uses that hostname’s `/.well-known/did.json`. Check that the document has the expected DID and claims the original handle. Its `#atproto_pds` service names the server to contact next.[^handle][^did]
3. Select **Find a post key**. The client sends the DID, the `app.bsky.feed.post` collection, and a limit of one to `com.atproto.repo.listRecords` at the PDS. The first record’s AT URI ends with its record key. An account with no public posts yields an empty list.[^list]
4. Select **Read the post**. The client gives `com.atproto.repo.getRecord` the same DID and collection, plus the key. Expect the post’s text and creation time in `value`. If you already have a DID-based post AT URI, you have the DID, collection, and key, so you can skip handle resolution and listing.[^record]
5. Switch to **Effect** and select **Run Effect**. Expect the same request sequence and, for the saved example, the same record. Fetch checks `response.ok` and checks the JSON in TypeScript. Effect uses `HttpClient.filterStatusOk` and decodes the JSON with `Schema`. Both use the same rules to choose the host.[^fetch][^effect]

## Compare the two reads

Bluesky’s AppView builds an index for the app. For a profile, `getProfile` accepts an account in `actor` and returns fields for display. For a post, `app.bsky.feed.getPosts` takes AT URIs and can include author details and counts. A PDS hosts the account’s repository. Its `getRecord` returns the value stored under the requested collection and key. The PDS address comes from the current DID document, so it can change when an account moves.[^reads][^did][^record][^appview]

See [AT Protocol identity](protocol/identity.md) for the DNS and HTTPS methods behind handle resolution. The lesson delegates that first lookup to Bluesky, then checks the DID document’s return link to the handle.[^handle][^reads]

Next, [follow a post through the stack](stack-walkthrough.md). Publish on two simulated PDSes and watch how the Relay and AppView bring both posts into one timeline.

[^handle]: [AT Protocol handle specification](https://atproto.com/specs/handle).

[^did]: [AT Protocol DID specification](https://atproto.com/specs/did).

[^reads]: [AT Protocol guide to reading data](https://atproto.com/guides/reading-data).

[^list]: [listRecords Lexicon](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/listRecords.json).

[^record]: [getRecord Lexicon](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/getRecord.json).

[^appview]: [Bluesky AppView post view shape](https://github.com/bluesky-social/atproto/blob/main/lexicons/app/bsky/feed/defs.json).

[^report]: Standalone report source in `experiments/pds-walkthrough/report.html`.

[^fetch]: Fetch example in `experiments/pds-walkthrough/fetch-post.ts`.

[^effect]: Effect example in `experiments/pds-walkthrough/effect-post.ts`.
