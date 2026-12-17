---
type: Specification
title: AT Protocol identity
description: Resolve a human-readable handle or persistent DID to the current account, PDS, and signing key.
tags: [atproto, identity]
sources:
  - id: did
    resource: https://atproto.com/specs/did
    title: AT Protocol DID specification
  - id: handle
    resource: https://atproto.com/specs/handle
    title: AT Protocol Handle specification
  - id: plc
    resource: https://web.plc.directory/spec/v0.1/did-plc
    title: DID PLC method specification
  - id: oauth
    resource: https://atproto.com/specs/oauth#identity-authentication
    title: AT Protocol OAuth identity authentication
---

# AT Protocol identity

A DID is the stable account identifier. A handle is a mutable DNS hostname shown to people. An account can change its handle or [move to a different Personal Data Server (PDS)](accounts-and-migration.md) while retaining its DID. Use DIDs for persistent app state and treat handles, service endpoints, and signing keys as resolved information with a freshness policy. [^did] [^handle]

## Resolution

1. Parse a handle as a hostname with protocol syntax and normalize its ASCII case. Find the DID using TXT at `_atproto.<handle>` with a `did=` value or the response body of `https://<handle>/.well-known/atproto-did`. Consult the spec for ambiguity handling and redirect limits. Resolve the resulting DID, then require the document to claim the normalized handle. A DNS or HTTPS result alone provides one direction of the binding. [^handle]
2. Resolve the DID using its method. AT Protocol supports `did:plc`, which has a signed operation log and a public directory, and the hostname-only AT Protocol profile of `did:web`, which fetches a DID document at HTTPS `/.well-known/did.json` in production. DID syntax validation and resolution support are separate decisions. [^did] [^plc]
3. Read the AT Protocol fields from the document. The handle claim is an `at://` URI in `alsoKnownAs`. The PDS is the service matching `#atproto_pds` and `AtprotoPersonalDataServer`. Repository verification uses the `#atproto` verification method, a Multikey controlled by the account DID. Support both relative and DID-qualified fragment IDs. [^did]

## SDK consequences

- Keep syntax codecs pure. Resolution has dependencies on DNS, HTTP, and cache freshness. Preserve distinctions between missing resolution, temporary upstream failure, mismatched claims, unsupported methods, and invalid documents so callers can choose whether to retry. The handle spec defines `handle.invalid` for a known DID whose handle is confirmed invalid. [^handle]
- Keep browser and server resolvers replaceable. Browsers lack raw TXT lookup, so the OAuth spec points to options such as DNS over HTTPS or a supporting service. OAuth also recommends identity cache lifetimes below ten minutes for its authentication flow. [^oauth]
- Refresh identity when interpreting identity change hints or recovering from a signature check where keys may have rotated. A resolved PDS URL may still be unavailable during a migration. Repository authentication depends on the appropriate signing key and sync depends on the current hosting state. [^did] See [repositories](repositories.md) and [synchronization](synchronization.md).

[^did]: [AT Protocol DID specification](https://atproto.com/specs/did).

[^handle]: [AT Protocol Handle specification](https://atproto.com/specs/handle).

[^plc]: [DID PLC method specification](https://web.plc.directory/spec/v0.1/did-plc).

[^oauth]: [AT Protocol OAuth identity authentication](https://atproto.com/specs/oauth#identity-authentication).
