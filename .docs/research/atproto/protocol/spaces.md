---
type: Reference
title: Spaces and access to shared data
description: How Spaces hold data with a defined audience and synchronize separately from the public repository.
tags: [atproto, spaces, permissions]
sources:
  - id: spaces
    resource: https://atproto.com/specs/space
    title: AT Protocol Spaces overview
  - id: proposal
    resource: https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data
    title: Spaces proposal
  - id: permissions
    resource: https://atproto.com/specs/permission
    title: AT Protocol permissions specification
---

# Spaces and access to shared data

A space gives records and media a shared context with its own access rules. An account that controls the space grants access, and participating accounts store their own records on their own hosts. Spaces can hold personal drafts, subscriber-only posts, or group discussions.[^spaces]

Access controls determine who can read and write. Hosts that store the data can read it. Each space record address identifies the space and the account that owns the record. Space data uses a separate method for synchronizing changes from the public repository firehose.[^spaces][^proposal]

For a client, OAuth permissions govern what the app can do on the user's behalf. Space access rules govern what the account can do inside the space. See [OAuth](oauth.md) and compare the [public repository](repositories.md). The Spaces overview links to the proposal for the detailed API and synchronization rules.[^spaces][^permissions]

[^spaces]: [AT Protocol Spaces overview](https://atproto.com/specs/space)

[^proposal]: [Spaces proposal](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data)

[^permissions]: [AT Protocol permissions specification](https://atproto.com/specs/permission)
