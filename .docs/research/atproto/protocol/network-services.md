---
type: Reference
title: AT Protocol network services
description: The roles of the PDS, Relay, AppView, feed generator, and labeler for a public AT Protocol app.
tags: [atproto, network, feeds, moderation]
sources:
  - id: overview
    resource: https://atproto.com/guides/overview#network-architecture
    title: AT Protocol network architecture
  - id: stack
    resource: https://atproto.com/guides/the-at-stack
    title: The AT Stack guide
  - id: proxy
    resource: https://atproto.com/specs/xrpc#service-proxying
    title: XRPC service proxying
  - id: labels
    resource: https://atproto.com/specs/label
    title: Labels specification
  - id: feed
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/lexicons/app/bsky/feed/getFeedSkeleton.json
    title: Bluesky feed generator API
---

# AT Protocol network services

AT Protocol is federated. Independently operated servers participate by following shared rules for identity, data, and requests. A service can handle more than one of the roles below.[^overview][^stack]

| Service                    | What it does                                                                                                                                | Where it fits in a frontend                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Personal Data Server (PDS) | Hosts an account's public repository and media. Hosts authenticated APIs and can forward requests to other services.                        | A frontend publishes to the account's PDS and can read the current record there.                     |
| Relay                      | Collects repository updates from multiple hosts and publishes an aggregated stream.                                                         | A backend that maintains an index can subscribe to the Relay.                                        |
| AppView                    | Reads updates and builds app-specific responses, such as post views, profile views, search results, and counts.                             | A frontend queries the AppView to display a profile or timeline.                                     |
| Feed generator             | Chooses and orders posts. In Bluesky's custom feed API, the generator returns post URIs and the requesting service fills in the post views. | A user chooses a feed. The frontend receives the resulting post views from the AppView.              |
| Labeler                    | Publishes annotations for accounts or records. A label identifies its source, its subject, and a value.                                     | The frontend can hide content or show warnings based on labels, app policy, and the user's settings. |

The protocol defines how services communicate. Application Lexicons define which posts, follows, and other records those services understand. An AppView can build an index for its chosen set of Lexicons. Labelers supply information that apps can apply, while hosts and other network services can independently decide which content to distribute.[^overview][^stack][^feed][^labels]

An anonymous read can go straight to an AppView that exposes the public endpoint. For a signed-in request routed through a PDS, the client sends the HTTP request to the PDS. The `atproto-proxy` header can identify the destination service by its DID and a service name within that DID document.[^proxy]

See [XRPC](xrpc.md) for request routing, [synchronization](synchronization.md) for repository updates, and [Spaces](spaces.md) for data with separate access rules.

[^overview]: [AT Protocol network architecture](https://atproto.com/guides/overview#network-architecture)

[^stack]: [The AT Stack guide](https://atproto.com/guides/the-at-stack)

[^proxy]: [XRPC service proxying](https://atproto.com/specs/xrpc#service-proxying)

[^labels]: [Labels specification](https://atproto.com/specs/label)

[^feed]: [Bluesky feed generator API](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/lexicons/app/bsky/feed/getFeedSkeleton.json)
