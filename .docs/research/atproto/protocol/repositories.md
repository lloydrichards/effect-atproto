---
type: Specification
title: Repository integrity and atomic writes
description: What a signed head proves, when to trust local blocks and why one transaction includes the public event.
tags: [atproto, repository, cid, mst, car]
sources:
  - id: repo
    resource: https://atproto.com/specs/repository
    title: AT Protocol Repository specification
  - id: verifier
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/verify/src/main.rs
    title: Independent Rust verifier
  - id: blobs
    resource: https://atproto.com/specs/blob
    title: AT Protocol Blobs specification
  - id: blocks
    resource: ../../../../apps/pds/src/pds/BlockStore.ts
    title: SQLite block lifetime, record index and commit transaction
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/restart.ts
    title: Writer process, crash injection, and replay checks
  - id: host
    resource: ../../../../apps/pds/src/pds/Repository.ts
    title: Account membership, head conflicts and host event replay
  - id: storage
    resource: ../../../../apps/pds/test/Storage.test.ts
    title: Large restore and writer termination checks
---

# Repository integrity and atomic writes

## What the signature proves

A record URI names a slot under an [account DID](identity.md). Its CID identifies specific content. Two paths can share a CID. The Merkle search tree maps record paths to CIDs, so an unchanged tree root can accompany a new signed revision. Verify the expected DID, key and [canonical bytes](lexicon-and-data-model.md#wire-representations) before trusting a remote commit.[^repo]

A valid signature authenticates a root. It cannot establish that the sender supplied every block. An independent verifier accepted a signed commit from an export missing a record block. Both a full traversal and a read of that record detected the omission.[^verifier]

Distinguish a full repository CAR from a partial event diff. Require every block needed for the claimed traversal or proof, regardless of archive order. A blob reference identifies separately stored bytes. Moving a repository requires transferring that media separately.[^repo][^blobs]

## Durable block storage

Use `SignedRepo.Repository.openBlocks` only with a trusted local head. Checking each fetched block against its CID permits a point read or staged change without loading the whole tree. This check cannot establish completeness for an untrusted import.

The PDS fixes account membership and signing keys on first startup. Each DID owns its head and blocks. Keep the record index consistent with the signed tree. Collect a record block only after its last path disappears. Out-of-band changes invalidate trust in the index. Refuse writes and exports until the host can establish consistency again.[^blocks]

## Commit the event with the write

A crash between separate head and event writes once left a newer repository behind a perfectly contiguous event log. A subscriber following the log had no gap to detect.[^probe]

Stage the batch against one head. Compare that head and commit the replacement, changed blocks, record index and one public event in the same SQLite transaction. A stale caller precondition is `InvalidSwap`. An unpinned writer that loses the race gets `RepoBusy`. Both require a fresh look at the account state before retrying.[^host][^blocks]

Mixed-batch rollback and process death around a single-record commit have separate coverage. They leave open what happens if a writer dies during a mixed batch while another account advances. Verify both heads and the [shared host sequence](synchronization.md) together.[^storage]

[^repo]: The repository specification defines signed commits, trees and CAR exports.

[^verifier]: The archived Rust verifier checked a deliberately incomplete export.

[^blobs]: Blob data lives outside the signed repository.

[^blocks]: The SQLite store maintains blocks, the path index and the event log together.

[^probe]: The archived restart experiment compared separate persistence with a single transaction.

[^host]: The host resolves account membership and handles concurrent writes.

[^storage]: Crash recovery checks inspect both repositories and the next event.
