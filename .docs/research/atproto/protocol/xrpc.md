---
type: Specification
title: XRPC transport and routing
description: Map Lexicon endpoint definitions to HTTP methods, service targets, request encoding, and typed errors.
tags: [atproto, xrpc, http]
sources:
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: AT Protocol XRPC specification
  - id: reads-writes
    resource: https://atproto.com/guides/reads-and-writes
    title: AT Protocol Reads and Writes
  - id: apply-writes
    resource: https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/applyWrites.json
    title: Repository batch write Lexicon
---

# XRPC transport and routing

The endpoint path is `/xrpc/<NSID>` at the HTTP origin root. A Lexicon `query` uses GET and follows cacheable, read-only semantics. A `procedure` uses POST and may mutate state. Encode query arrays as repeated parameters, booleans as lowercase literals, and strings without additional quotes. Include declared parameter defaults for consistent cache behavior. Body types can be JSON, specific binary types, or media type patterns. Decode the response according to the endpoint's declared content type. See [Lexicon and the data model](lexicon-and-data-model.md). [^xrpc]

## Choosing a target

- Repository writes go to the account's PDS. Public application reads can go directly to the AppView that provides them. Choose the [service](network-services.md) from the operation and account context, then address the method by its NSID. [^xrpc] [^reads-writes]
- Some authenticated application requests go through the PDS to an AppView or another service. With explicit proxying, the `atproto-proxy` header contains a service DID and service entry fragment. The PDS resolves this service and authenticates the forwarded request. Receiving services use short-lived service JWTs tied to the recipient and, where provided, the method, with an issuer key from the appropriate DID document. Treat proxy selection as a routing input. [^xrpc]
- [AT Protocol OAuth](oauth.md) authorizes clients against the PDS with DPoP. Legacy app-password sessions use the same login/session endpoints as password-based JWT sessions and issue access and refresh JWTs. They are a separate authentication strategy from OAuth. [^xrpc]

## Writes and errors

Separate record operations from application-specific read methods. A post write stores an `app.bsky.feed.post` record via a generic `com.atproto.repo.*` method. `applyWrites` batches repository creates, updates, and deletes. Its optional `swapCommit` is a CAS guard against the current commit CID and returns the declared `InvalidSwap` error when the expected commit no longer matches. Treat mutation retries after an ambiguous transport failure as a caller decision supported by stable record keys, preconditions, or a follow-up read. [^reads-writes] [^apply-writes] See [repositories](repositories.md).

XRPC failures should return a JSON object with a string `error` name and optional `message`. An SDK should preserve the HTTP status, headers relevant to retry or authentication, and any recognized endpoint error. Define fallback behavior for a plain-text upstream failure or an unknown error name so the original status remains visible. [^xrpc]

The [Effect XRPC client comparison](../effect/xrpc-client.md) replays the same Lexicon fixtures through direct and generated clients and records how they handle parameter defaults, media types, and named errors.

The [agreed Effect API](../effect/xrpc-api-design.md) maps these rules to shared descriptors, typed handlers, and scoped bodies.

[^xrpc]: [AT Protocol XRPC specification](https://atproto.com/specs/xrpc).

[^reads-writes]: [AT Protocol Reads and Writes](https://atproto.com/guides/reads-and-writes).

[^apply-writes]: [Repository batch write Lexicon](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/applyWrites.json).
