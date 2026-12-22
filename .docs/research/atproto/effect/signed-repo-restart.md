---
type: Experiment
title: Repository writes and sync events across restart
description: Compare separate SQLite writes with one transaction when a process dies before persisting a signed repository update's sync event.
tags: [atproto, effect, repository, sync, sqlite]
sources:
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/restart.ts
    title: Writer process, crash injection, and replay checks
  - id: store
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/signed-repo/restart-store.ts
    title: SQLite snapshot and event storage
  - id: sqlite
    resource: https://sqlite.org/wal.html#how_wal_works
    title: SQLite write-ahead logging
  - id: stream
    resource: https://atproto.com/specs/event-stream#sequence-numbers
    title: AT Protocol event stream sequence and cursor rules
  - id: commit
    resource: https://raw.githubusercontent.com/bluesky-social/atproto/main/lexicons/com/atproto/sync/subscribeRepos.json
    title: subscribeRepos commit event Lexicon
---

# Repository writes and sync events across restart

Saving a repository update and its event separately left the second post readable from the repo and absent from stream replay after a crash. Saving both in one SQLite transaction kept the repository and the replayed stream at the same commit in every tested case.[^probe][^store]

## Original setup

The archived restart run used the [signed export setup](signed-repo-export.md#original-setup) with Bun 1.4.2 and SQLite 3.53.2 with write-ahead logging (WAL) and `synchronous=FULL`. It uses `@atproto/repo` 0.12.2 and `@atproto/lex-cbor` 0.1.12 to prepare the signed commits and encode the stream frames.[^probe][^store][^sqlite]

Each case starts with one persisted post and its `#commit` event at sequence `1`. The parent gives a child process a prepared second signed commit, a full CAR snapshot, and a `#commit` payload with the relevant blocks for that change. SQLite assigns sequence `2` when the event is inserted. The child signals after updating the repository head and snapshot, just before it inserts the event. The parent waits for that signal, sends `SIGKILL`, and opens a new SQLite connection after the child exits. A separate case kills the child after the transaction commits.[^probe][^store][^commit]

The restart check reads the second post from the saved CAR and opens a separate, empty repository. It replays the saved frames from cursor `1`, including the event at that cursor. For each frame, it verifies the signed CAR diff against the prior replayed repo, checks the revision and declared record operation, and applies the update. It compares the final replayed head and post with the saved snapshot.[^probe][^stream]

## Observed after reopening SQLite

| Case                                                   | Post in saved repo | Events replayed | Post in replayed repo | Heads agree |
| ------------------------------------------------------ | ------------------ | --------------- | --------------------- | ----------- |
| Separate writes, killed before saving the second event | Present            | `1`             | Absent                | No          |
| One transaction, killed before saving the second event | Absent             | `1`             | Absent                | Yes         |
| Retry the rolled-back write in a fresh worker          | Present            | `1, 2`          | Present               | Yes         |
| One transaction, killed after commit                   | Present            | `1, 2`          | Present               | Yes         |

In the separate-write case, the missing event is at the end of the stream. A consumer can resume and receive a valid sequence `1` without learning that the repository already has a second post. A contiguous replay provides no evidence about a write the stream never recorded.[^probe][^stream]

For the [two-PDS demo](../two-pds-proof-of-concept.md), the tested design puts the durable repository state, the event payload, and its sequence number in one transaction. The stream can publish and replay committed rows. If the writer dies after commit, a reconnecting consumer can still read the saved event. This follows the event stream spec's guidance to persist events and sequence numbers before sending them.[^store][^stream]

The fixture uses one writer and a full CAR snapshot per saved head. It exercises process death and reads the event log locally. The [concurrent write spike](concurrent-pds-restart.md) shares the event sequence between two accounts on one PDS. The [research plan](../research-questions.md#can-the-relay-recover-updates-from-either-pds-independently) covers replay over the actual subscription and recovery when a cursor expires.[^probe][^store]

[^probe]: Crash and replay checks in the archived `signed-repo/restart.ts`.

[^store]: SQLite fixture in the archived `signed-repo/restart-store.ts`.

[^sqlite]: [SQLite write-ahead logging](https://sqlite.org/wal.html#how_wal_works).

[^stream]: [AT Protocol event stream sequence and cursor rules](https://atproto.com/specs/event-stream#sequence-numbers).

[^commit]: [subscribeRepos commit event Lexicon](https://raw.githubusercontent.com/bluesky-social/atproto/main/lexicons/com/atproto/sync/subscribeRepos.json).
