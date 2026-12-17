---
type: Tutorial
title: Interactive AT Protocol lessons
description: Read from an AppView and a PDS, then follow two simulated posts through the planned Effect stack.
tags: [atproto, effect, tutorial, pds, relay, appview]
sources:
  - id: build
    resource: ../../../experiments/build-learning-reports.ts
    title: Build all three interactive reports
  - id: simulation
    resource: ../../../experiments/stack-walkthrough/walkthrough.ts
    title: Two-PDS browser simulation
  - id: stack
    resource: https://atproto.com/guides/the-at-stack
    title: AT Protocol stack guide
  - id: cursor
    resource: https://atproto.com/specs/event-stream#sequence-numbers
    title: Event stream cursor rules
---

# Interactive AT Protocol lessons

Read a Bluesky profile, find the host that stores a public post, then follow a new post through the planned Effect stack. Each report works offline. The first two also offer live public reads.[^build][^stack]

## Build the reports

From the workspace root, install the dependencies and run the report build.[^build]

```sh
bun install --frozen-lockfile
bun run experiments/build-learning-reports.ts
```

Open `experiments/profile-walkthrough/dist/profile-walkthrough.html` in a browser. Use the links at the top of each report to move through the series.[^build]

1. [Read a public Bluesky profile](profile-walkthrough.md). Send the same XRPC request with Fetch and Effect and see a profile from Bluesky's AppView.
2. [Read a public post from its PDS](pds-walkthrough.md). Resolve a handle to a DID and its current host. Read a post directly from the account's repository.
3. Open **Follow a post through the stack**. Publish example records onto two simulated PDSes, then collect, index, and read them. You can also open `experiments/stack-walkthrough/dist/stack-walkthrough.html` directly.[^simulation]

## Follow a post through the stack

1. Select **Publish as Ana** and **Publish as Bo**. Each new post appears under its author's PDS. Both PDSes can assign sequence `1` to their first update.
2. Select **Collect updates**, then **Index updates** and **Read timeline**. Both posts appear in the timeline once the AppView has indexed them and the frontend has read the result.[^simulation]
3. Disconnect PDS A from the Relay. Publish as both authors again and repeat the three steps. Bo's second post appears in the timeline. Ana's second post is already saved and stays available on PDS A.[^simulation]
4. Reconnect PDS A. Select **Collect updates** and check the Relay's message. Resuming at the saved cursor can replay the boundary event. The simulation skips that event and forwards Ana's second post. Index and read again to see it once.[^cursor][^simulation]

This exercise uses in-browser records and controls for each handoff. The [two-PDS proof of concept](two-pds-proof-of-concept.md) describes the networked demo. The [research questions](research-questions.md#research-for-the-two-pds-demo) cover implementing and verifying the real writes, signed commits, streams, and feed index.

[^build]: Standalone report build in `experiments/build-learning-reports.ts`.

[^simulation]: Offline simulation in `experiments/stack-walkthrough/walkthrough.ts`.

[^stack]: [AT Protocol stack guide](https://atproto.com/guides/the-at-stack).

[^cursor]: [Event stream cursor rules](https://atproto.com/specs/event-stream#sequence-numbers).
