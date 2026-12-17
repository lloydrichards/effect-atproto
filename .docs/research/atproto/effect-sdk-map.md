---
type: Design
title: Effect SDK design map
description: Shared protocol boundaries and dependencies for Effect-native AT Protocol clients and servers.
status: draft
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
---

# Effect SDK design map

The [two-PDS proof of concept](two-pds-proof-of-concept.md) is the first use case for this shared code. This map covers protocol code that a client or service can reuse. The proof of concept also needs server handlers, repository storage, an update stream, a feed index, and a frontend.

The [first end-to-end XRPC slice](effect/public-xrpc-api.md) implements the shared unary contract, explicit-origin client, and Effect router bindings.

The [agreed XRPC API](effect/xrpc-api-design.md) shares Lexicon descriptors between the explicit-origin client and typed server handlers. The [agreed OAuth client API](effect/oauth-client-api-design.md) binds an authenticated client to a verified PDS and keeps session storage, refresh, and sign-out at that boundary. The [SDK comparison](sdks/sdk-comparison.md) and Effect 4.2.0's [GraphQL](effect/graphql-codegen.md) and [Protobuf/OTLP](effect/protobuf-otlp.md) implementations show precedents at different layers.

## What a caller connects to

A personal data server (PDS) hosts the account repository and serves account-scoped operations. A Relay aggregates repository streams. An AppView builds application-specific views and indexes over network data. Feed generators and labelers have their own service contracts.[^stack]

| Use case                                                | Destination and boundary                                                                                                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read account metadata, a record, or a repository export | Resolve the account's current PDS when targeting the authoritative host. Choose an explicit origin when the caller already has one.                         |
| Read an application view anonymously                    | Address an AppView that exposes the endpoint directly.                                                                                                      |
| Write as an account or request a signed-in view         | Present account authorization to the PDS. For a proxied AppView or other service, keep the PDS request origin and the service DID/fragment distinct.[^xrpc] |
| Build an index from network events                      | Consume a chosen PDS or Relay stream and track its cursor. [Synchronization](protocol/synchronization.md) defines recovery and verification boundaries.     |

## Candidate components

| Boundary                                | Responsibilities                                                                                                                                                                                                        | Evidence and open choice                                                                                                                                                                                                     |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Identifiers and wire data**           | Parse DIDs, handles, NSIDs, AT URIs, record keys, and other protocol formats. Represent AT data-model values across JSON and canonical binary encodings. Keep network lookups outside pure codecs.                      | [Identity](protocol/identity.md) and [Lexicon and the data model](protocol/lexicon-and-data-model.md). Test syntax formats and wire round trips independently.                                                               |
| **Lexicon model and generation**        | Validate versioned Lexicon documents, resolve references, and expose descriptors for records, queries, procedures, and subscriptions. Decide how application schemas enter the client.                                  | Compare [the official Lex SDK](sdks/official-lex-sdk.md), [atcute](sdks/atcute.md), and [Effect GraphQL generation](effect/graphql-codegen.md). Try generated Schema values versus an adapter around existing validators.    |
| **Unary XRPC**                          | Map descriptors and input to HTTP method, path, query parameters, headers and body. Decode declared and unknown remote errors, transport failures and invalid responses. Keep JSON, bytes and empty bodies expressible. | [XRPC](protocol/xrpc.md) and [Effect HTTP client fit](effect/xrpc-client.md). Compare `HttpClient` wrapping with a generated `HttpApi` client using the same fixtures.                                                       |
| **Identity and routing**                | Resolve and verify handles and DIDs, discover current endpoints, and define caching and refresh behavior. Pass a selected origin into transport.                                                                        | [Identity](protocol/identity.md). Separate syntax errors from lookup, verification, and service selection failures.                                                                                                          |
| **Authentication and sessions**         | Connect identity and OAuth discovery to redirect state, proof generation, credential persistence, refresh coordination and authorized requests. Plug this behavior into the request boundary.                           | [OAuth](protocol/oauth.md) and [SDK comparison](sdks/sdk-comparison.md). Compare wrapping a mature OAuth client with exposing a native session service.                                                                      |
| **Repository operations and integrity** | Expose remote CRUD as XRPC conveniences. A local repository reader has additional work across CAR, CID, Merkle search trees and commit signatures. Blob upload and download follow their own media semantics.[^blobs]   | [Repositories](protocol/repositories.md) and [Protobuf/OTLP](effect/protobuf-otlp.md). Evaluate using existing binary codecs behind Effect boundaries.                                                                       |
| **Subscriptions and sync**              | Decode streamed frames, represent bounded consumption, release sockets on cancellation, and make cursor/replay and recovery explicit. Choose the sync verification level for each use case.                             | [Synchronization](protocol/synchronization.md) and [Effect streams and resources](effect/streams-and-resources.md). A consumer of Jetstream and a replica that verifies signed commits have different inputs and guarantees. |
| **Application conveniences**            | Compose operations for pagination, record conversions, app-specific lexicons, media, and moderation. Label transport is a protocol capability and applying labels depends on the application's policy.[^labels]         | [Official legacy API](sdks/official-legacy-api.md). Decide which conveniences belong with shared protocol tooling and which belong with an application Lexicon.                                                              |

## Protocol dependencies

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

For an anonymous request, validate input against the descriptor, send it to the supplied origin, and decode the response as declared by that endpoint. A signed-in request uses the account's session-bound client and sends to the verified PDS.[^xrpc]

The [API questions](research-questions.md#api-decisions-before-implementation) track the remaining design choices. The [research experiments](research-questions.md#research-for-the-two-pds-demo) cover the evidence needed for the full stack.

[^stack]: [AT Protocol network architecture](https://atproto.com/guides/overview#network-architecture)

[^xrpc]: [XRPC specification](https://atproto.com/specs/xrpc)

[^blobs]: [Blobs specification](https://atproto.com/specs/blob)

[^labels]: [Labels specification](https://atproto.com/specs/label)
