---
type: Experiment
title: Concurrent account writes on one PDS
description: Test one shared SQLite sequence across two accounts, then resume stream replay after a writer dies and compare both repository heads.
tags: [atproto, effect, pds, sync, sqlite]
sources:
  - id: host
    resource: ../../../../apps/pds/src/pds/Repository.ts
    title: Account membership, head conflicts and host event replay
  - id: blocks
    resource: ../../../../apps/pds/src/pds/BlockStore.ts
    title: SQLite block lifetime, record index and commit transaction
  - id: account-tests
    resource: ../../../../apps/pds/test/Pds.test.ts
    title: Write authorization, mixed batches, concurrent writers and backup
  - id: crash-writer
    resource: ../../../../apps/pds/test/support/CrashWriter.ts
    title: Update held before or after the outer SQLite commit
  - id: recovery
    resource: ../../../../apps/pds/README.md
    title: Backup, restore and downstream checkpoint handling
  - id: storage
    resource: ../../../../apps/pds/test/Storage.test.ts
    title: Large restore and writer termination checks
  - id: rss
    resource: https://github.com/lloydrichards/effect-atproto/blob/43f8b1abf60e7f0154a8d29f18bb88d86e5c0e92/apps/pds/README.md
    title: Original host restore measurements
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/concurrent-restart.ts
    title: Two-process writer and replay probe
  - id: store
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/restart-store.ts
    title: Shared SQLite event log and per-account repository heads
  - id: replay
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/restart-replay.ts
    title: Signed CAR and commit replay helpers
  - id: transactions
    resource: https://www.sqlite.org/lang_transaction.html
    title: SQLite transactions and write locks
  - id: sequence
    resource: https://www.sqlite.org/autoinc.html
    title: SQLite AUTOINCREMENT behavior
  - id: stream
    resource: https://atproto.com/specs/event-stream#sequence-numbers
    title: AT Protocol event stream sequence numbers and cursors
---

# Concurrent account writes on one PDS

One host orders public events across accounts. A subscriber saves one cursor for that host and a separate verified head for each DID. The archived experiment established this with complete CAR snapshots. The current PDS persists blocks and exports a CAR on demand.[^probe][^host][^blocks]

## Durable block storage

The first successful startup fixes the host's set of DIDs and signing keys. A write must be authorized for the account resolved from its DID or handle. Each account has its own signed head. The demo still starts one account per process and uses an in-memory OAuth issuer. Public accounts stay on the reference PDS.[^host][^account-tests][^recovery]

A write stages a signed change against the current head. SQLite compares that head and commits the replacement, changed blocks, record index and public event together. A stale pinned head returns `InvalidSwap`. An unpinned writer that loses the race returns `RepoBusy`. Two paths can share a record block, so collection checks the final index before deleting it. Changes to blocks or the index outside the commit path leave the account dirty. The host refuses snapshots and writes until the account has a trustworthy head again.[^host][^blocks]

The normal PDS suite checks mixed writes in one event, rollback of a failed batch and isolation between accounts. The separate crash writer performs a single `put` on one account. Killing it before the outer commit leaves the old value. Killing it afterward preserves the new value. Both cases reopen the database, check the other account, append its next event and verify both signed exports.[^account-tests][^crash-writer][^storage]

## Original setup

The archived probe used the [signed export setup](signed-repo-export.md#original-setup) with Bun 1.4.2 and SQLite 3.53.2 in WAL mode. Each account has its own DID, signing key, and signed repository. Both accounts write to one database.[^probe][^store]

Each writer opens its own SQLite connection. One writer holds a `BEGIN IMMEDIATE` transaction after updating its repository head and inserting its event. The probe confirms the second writer gets `SQLITE_BUSY` before releasing or killing the first. A separate read while the lock is held sees the previously committed heads and events.[^probe][^transactions]

SQLite allocates each event's sequence with one `INTEGER PRIMARY KEY AUTOINCREMENT` column. The repo head, CAR snapshot, event payload, and assigned sequence commit together. When reading the log, the probe adds the stored sequence to the event payload to form the `#commit` frame.[^store][^replay][^sequence]

## Observed after each restart

| Checkpoint                                | Committed stream in order         | Heads verified by replay               |
| ----------------------------------------- | --------------------------------- | -------------------------------------- |
| Seed one post per account                 | `1 A`, `2 B`                      | A's first commit and B's first commit  |
| A dies before committing, then B finishes | `1 A`, `2 B`, `3 B`               | A's first commit and B's second commit |
| A retries and B writes again              | `1 A`, `2 B`, `3 B`, `4 A`, `5 B` | A's second commit and B's third commit |

A's first attempt had allocated sequence `3` inside its uncommitted transaction. The reader never saw that event. After rollback, SQLite assigned `3` to B. The two assignments produced one committed event at sequence `3`.[^probe][^sequence]

The consumer resumed from `2` after the crash and `3` after both writers finished. Each query returned the cursor's boundary event. The consumer checked that it matched the saved event and applied each later signed diff against the prior head for that DID. A second consumer replayed from the start and reached the same two heads. The PDS cursor tracks progress across accounts. Each account's repository revision tracks its own history.[^probe][^replay][^stream]

## Large backup and restore

Use `host.backup` outside a transaction to copy the whole host. Restore to a fresh path with the original account configuration and keys. Startup compares the record index with the signed tree and checks for missing record blocks without reading every record body. A full export still buffers a CAR in memory.[^recovery][^blocks]

A backup can predate a downstream cursor. A cursor above the restored tip fails with `FutureCursor`, and later writes can reuse discarded sequence numbers. Restore the matching downstream state and checkpoint together or rebuild that provider from the start before resuming writes.[^recovery]

Run `bun run --cwd apps/pds test:storage` for the opt-in checks. One restores a backup containing two accounts and verifies a signed CAR larger than 16 MiB after deleting a record. The others kill the writer on either side of the commit and check the surviving heads and next sequence.[^storage]

At revision `43f8b1ab`, Alice’s final CAR contained 7,000 records and measured 19,777,287 bytes (18.86 MiB). The original run sampled resident memory and its high-water mark from `/proc/self/status` on Linux x86-64 with Bun 1.4.2. Values include Vitest, the SDK and SQLite. They describe one process and vary with garbage collection and generated keys.[^rss]

| Stage                         | RSS (MiB) | Peak so far (MiB) |
| ----------------------------- | --------: | ----------------: |
| Empty host                    |       182 |               182 |
| Populated host                |       369 |               384 |
| Backup                        |       391 |               395 |
| Reopen restored copy          |       335 |               395 |
| Point reads and two pages     |       335 |               395 |
| Delete                        |       335 |               395 |
| Full exports and verification |       427 |               427 |

## What this gives the two-PDS demo

Use a sequence allocator per PDS event stream and keep each repository's head separate. Allocate the sequence in the transaction that records the write, and publish from committed rows in sequence order. The fixture produced `1` through `5`. The protocol allows gaps and requires increasing sequence numbers within a provider and endpoint.[^store][^stream]

The fixture uses a separate writer per account and reads a local event log. The [Relay research](../research-questions.md#can-the-relay-recover-updates-from-either-pds-independently) tests the next boundary, where two PDS streams have their own cursors and the Relay gives downstream clients a new one.[^probe]

[^host]: Host configuration, account resolution and the shared event stream.

[^blocks]: A successful commit clears the dirty flag after persisting blocks and index changes.

[^account-tests]: The in-process host checks exercise authorization, rollback and competing writers.

[^crash-writer]: The child signals readiness on one side of the commit and waits for termination.

[^recovery]: The host runbook covers fresh database paths, keys and downstream reconciliation.

[^storage]: The current recovery suite verifies CARs with `@atproto/repo`.

[^rss]: The original measurement table and restore procedure at revision `43f8b1ab`.

[^probe]: Lock contention, process death, and replay assertions in the archived `signed-repo/concurrent-restart.ts`.

[^store]: SQLite storage and stream queries in the archived `signed-repo/restart-store.ts`.

[^replay]: Frame encoding and signed diff verification in the archived `signed-repo/restart-replay.ts`.

[^transactions]: [SQLite transactions and write locks](https://www.sqlite.org/lang_transaction.html).

[^sequence]: [SQLite AUTOINCREMENT behavior](https://www.sqlite.org/autoinc.html).

[^stream]: [AT Protocol event stream sequence numbers and cursors](https://atproto.com/specs/event-stream#sequence-numbers).
