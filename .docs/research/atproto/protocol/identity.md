---
type: Specification
title: Account identity and changes of host
description: Which bindings must be verified again when a handle, PDS or signing key changes.
tags: [atproto, identity]
sources:
  - id: did
    resource: https://atproto.com/specs/did
    title: AT Protocol DID specification
  - id: handle
    resource: https://atproto.com/specs/handle
    title: AT Protocol Handle specification
  - id: account
    resource: https://atproto.com/specs/account
    title: AT Protocol accounts specification
---

# Account identity and changes of host

## Account identity outlives its location

Key persistent account state by DID. A handle can change owners, a PDS can change during migration and a signing key can rotate independently. Treat each as a claim with its own verification and freshness requirements.[^did]

Keep syntax validation pure. A well-formed DID may use a method the resolver cannot handle. Starting from a handle, normalize its case, resolve it to a DID and require the DID document to claim that handle in `alsoKnownAs`. Starting from a DID, verify the reverse lookup before presenting an alias as a verified handle. A one-way claim lets one party impersonate the other.[^handle]

Separate a confirmed mismatch from a temporary lookup failure. A network outage cannot establish that an alias is invalid. Leave network access and caching to the resolver so a browser can use a different lookup service from a server.

## Migration and key rotation

Read the PDS service and repository verification key from the document for the expected DID. Accept both relative and DID-qualified fragment IDs. Resolve the account again after an identity hint. A cached key can also explain a failed signature check. Refresh an unpinned binding and verify the signature again before accepting the commit.[^did]

A move preserves the DID. It does not guarantee that the new host is active, has all the blobs or accepts an existing grant. Check hosting status at the relevant provider. During a move, preserve the last verified [synchronization checkpoint](synchronization.md) until the replacement is ready. An [OAuth client](../effect/oauth-client-api-design.md#authenticate-at-the-pds) must validate the new audience independently.[^account]

[^did]: The DID profile defines handle claims, PDS service entries and repository signing keys.

[^handle]: Handle verification requires both directions of the binding.

[^account]: The account specification separates identity, migration and per-service hosting status.
