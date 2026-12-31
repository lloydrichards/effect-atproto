---
type: Specification
title: Verified synchronization and replay
description: Which state belongs to a host, an account or a consumer and when a checkpoint can be trusted.
tags: [atproto, sync, firehose, jetstream, websocket]
sources:
  - id: sync
    resource: https://atproto.com/specs/sync
    title: AT Protocol Sync specification
  - id: event-stream
    resource: https://atproto.com/specs/event-stream
    title: AT Protocol Event Stream specification
  - id: reference-replay
    resource: https://github.com/bluesky-social/atproto/blob/83c6d6cf4d458fd9154f98f46eb08ecb2514d65d/packages/pds/src/sequencer/sequencer.ts#L113-L120
    title: Reference PDS range query
  - id: mixed-replay
    resource: ../../../../apps/appview/test/mixed-replay.ts
    title: Compare restart and rebuild across three PDS instances
  - id: relay-guide
    resource: ../../../../apps/relay/README.md#replay-and-recovery
    title: Replay and recovery by provider
  - id: storage
    resource: ../../../../apps/pds/test/Storage.test.ts
    title: Large restore and writer termination checks
  - id: recovery
    resource: ../../../../apps/relay/src/Recovery.ts
    title: Snapshot recovery limits
---

# Verified synchronization and replay

## Three kinds of progress

A PDS orders events for all its accounts on one sequence. The Relay saves a cursor per upstream provider and endpoint, a verified [repository head](repositories.md) per DID and a separate sequence for its own output. Advancing one account must never overwrite another account's head. A numeric gap alone cannot establish a missing update.[^sync][^event-stream]

Treat a raw firehose event as a claim. Verify the signed commit against [resolved identity](identity.md), check block CIDs and event metadata, and verify that the operations connect the saved tree to the new root. A valid transition proves delivered state. It cannot reveal a repository the provider omitted entirely. A filtered JSON feed such as Jetstream requires trust in its provider and has its own cursor semantics.[^sync]

## Why replay stays in the application

Resume from completed work. The event stream permits replay at the requested sequence. The reference PDS range query selects later sequences. A Relay following both providers has to handle both boundaries.[^event-stream][^reference-replay][^mixed-replay]

- The Relay accepts the next event or one exact replay of the boundary. It rejects changed content at the saved sequence and requires increasing sequences afterward. Commit the new head, provider checkpoint and downstream event together.
- The AppView trusts the Relay's verification and requires the saved boundary. It compares the commit CID or the complete account or sync payload to detect a replaced log. Commit the projection and checkpoint together. A missing or changed boundary requires reconciliation.

Keep `XrpcClient.subscribe` responsible for [one scoped connection](../effect/xrpc-api-design.md#resume-from-application-progress). Defer a shared `Sync.follow` until another consumer needs the same replay policy and transaction boundary. A generic reconnect loop could skip an uncommitted effect or accept a replaced history.

## Recovery after a gap

An identity hint triggers resolution. Account status applies at the reporting service. On reactivation keep the account hidden until its head is reconciled. A sync reset or expired cursor can require a verified snapshot. Preserve the last good checkpoint while recovering and let independent providers continue.[^relay-guide]

A restored backup can reuse sequence numbers for different commits. Restore the matching consumer state or rebuild that provider and its downstream projections. Resetting a cursor alone leaves records from discarded history. A clean replay should yield the same rows, heads and provider cursors.[^mixed-replay]

The PDS can restore a repository whose exported CAR exceeds 16 MiB. The Relay caps snapshot recovery at 16 MiB. A local restore does not establish recovery through that limit. Joining a new AppView to live traffic after its boundary has expired also needs a backfill strategy.[^storage][^recovery]

[^sync]: The sync protocol defines the proof and identity requirements for each event.

[^event-stream]: The event stream defines cursor scope, replay and expiry.

[^reference-replay]: The reference PDS filters with a strict greater-than comparison.

[^mixed-replay]: The mixed-provider comparison checks both replay boundaries against a clean rebuild.

[^relay-guide]: The Relay documents per-provider recovery and account reactivation.

[^storage]: The PDS storage suite verifies a large export after restore.

[^recovery]: The Relay bounds the snapshot it will accept.
