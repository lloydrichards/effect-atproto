---
type: Reference
title: Accounts and PDS migration
description: How account identity, hosting status, and repository data change when a user moves or leaves.
tags: [atproto, identity, accounts]
sources:
  - id: account
    resource: https://atproto.com/specs/account
    title: AT Protocol accounts specification
  - id: portability
    resource: https://atproto.com/guides/overview#account-portability
    title: Account portability overview
  - id: blob
    resource: https://atproto.com/specs/blob
    title: Blob specification
---

# Accounts and PDS migration

An account's DID identifies the account, and its DID document points to the current PDS. The PDS hosts the account's repository. An app can keep a follow or saved reference keyed by DID while resolving the current host when it needs to read or write account data.[^account][^portability]

## Moving the account

A move keeps the DID. The user's data moves to the new PDS, and an authorized update to the DID document points to the new host. The new PDS activates the account and emits an updated commit under its signing key. Downstream services can learn of the change from identity, account, and sync events.[^account]

A [repository export](repositories.md) contains repository data. Media files require separate transfer. If the old host is unavailable, recovery depends on having a usable copy of the data and the ability to update the DID document.[^blob][^portability][^account]

## Account status and deletion

An account's hosting status describes whether a given service considers it active. Deactivation, suspension, takedown, and deletion are examples of inactive states. A Relay or AppView can have different status information from the current PDS, because it learns from its upstream services and can apply its own hosting policies.[^account]

When the account removes a record, services are expected to stop serving it. Public copies may have already reached other systems. A frontend can recheck the source when it needs the current record, and an indexer needs to process deletions and account status updates as well as new posts.[^account]

See [identity](identity.md) for DID and handle resolution and [synchronization](synchronization.md) for the events that describe changes.

[^account]: [AT Protocol accounts specification](https://atproto.com/specs/account)

[^portability]: [Account portability overview](https://atproto.com/guides/overview#account-portability)

[^blob]: [Blob specification](https://atproto.com/specs/blob)
