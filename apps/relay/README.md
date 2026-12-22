# Relay

The Relay verifies signed repository updates from configured PDSes and publishes one public event stream.

## Run

Use `bun run dev` from the workspace root for the [full demo](../../.docs/agents/alchemy.md). The commands below run this app on its own.

Run `bun run dev` here and open [http://127.0.0.1:9003/health](http://127.0.0.1:9003/health). With no repository bindings configured, the app serves the scaffold health route. Copy [.env.example](.env.example) to `.env` to change the listen address or the health route's default PDS origins.

## Enable the public repo stream

For the local demo, start both [PDS instances](../pds/README.md#enable-protected-writes-and-public-repo-events) with test accounts. Set `RELAY_SOURCES` to a nonempty JSON list of account bindings. Each DID must appear once. Accounts on the same origin share one subscription. For example, a PDS that hosts two accounts can use these bindings.

```json
[
  {
    "origin": "https://pds.example",
    "did": "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
    "migrationOrigins": ["https://next.example"]
  },
  { "origin": "https://pds.example", "did": "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb" }
]
```

Replace the example origin and DIDs with your own. Pin `signingKey` to the **public** signing key DID printed by the PDS, or omit it to discover the key from the account's DID document on first use per connection. For the OAuth demo, use the `http://localhost:<port>` origin advertised in the DID document. Set `RELAY_DB` to a writable SQLite path and keep the same origin, account, and pin configuration across restarts. [AT Protocol DID documents](https://atproto.com/specs/did#did-documents)

With those variables set, run `bun run dev`. Connect to `ws://127.0.0.1:9003/xrpc/com.atproto.sync.subscribeRepos?cursor=0` to replay the verified feed and follow new events. Leave the cursor out to follow only new events. Downstream clients save the Relay's cursor. The Relay saves a separate upstream cursor for each origin and subscription endpoint. It verifies each commit against the last signed snapshot for that DID. The new snapshot, provider cursor, and Relay event commit together.

On the first restart with an existing demo database, the Relay migrates the account bindings, snapshots, and log in one transaction. It preserves upstream cursors and downstream sequence numbers, so the AppView can reuse its checkpoint. Back up the database before upgrading. The migration rebuilds the event table and requires space for a second copy during the transaction.

## Identity changes and host migration

An upstream `#identity` event tells the Relay to refresh an unpinned account's DID document. If a commit fails verification with a cached, unpinned key, the Relay checks for rotation and retries once with a changed key on the same PDS. Before downloading a snapshot to bridge a gap, the Relay refreshes any cached, unpinned key. Even on an empty database, a queued write may still carry the previous signature. The Relay can recover it through a newer snapshot signed by the current key once the stream reaches that head. The Relay ignores the event's handle and verifies subsequent commits with the current signing key. It saves the identity event as an upstream replay boundary. Identity hints stay on the upstream connection. The Relay ignores hints outside its configured routes without advancing its checkpoint. Unless the current host confirms inactivity, a failed lookup leaves the cursor at its previous verified event, and transient failures retry from there.

To follow a move, list the trusted destination origins in that account's `migrationOrigins`, as in the first binding above. The original origin remains trusted. Leave the field out to keep the account on the original host. Pinned accounts keep their configured key and host and cannot specify migration destinations.

The DID document must name an allowed origin. The Relay checks that `Repo.describeRepo` and `Sync.getRepoStatus` identify the same DID and that the repository is active. While activation is pending the Relay keeps the old route and cursor and retries. For accounts with migration destinations, it also checks the DID document every 30 seconds so it can discover a move when the former PDS is silent. It carries the verified snapshot to the new host and resumes at that host's own cursor. A background check recovers writes that other accounts passed before the move. Replaying the inherited head advances the host cursor without duplicating a commit. The saved route survives a restart, and the old host can no longer update that DID. The Relay skips late events for the moved DID and continues following other accounts on the former host. Keep the original binding and the active destination in the configuration across restarts.

## Account status

The Relay publishes `#account` events from the current provider on the same sequence as verified commits. For accounts that can move, the Relay refreshes the DID document before publishing a status change. If the document no longer exists, the saved host can still report a deletion. An inactive account keeps its last verified snapshot. The Relay advances past its writes without publishing them. Other accounts on that provider continue normally. The Relay skips status frames outside its configured routes.

The DID document can disappear before the Relay processes a queued `#identity`, `#commit` or `#sync`. The repository can also become unavailable during snapshot recovery before the final `#account` event arrives. The Relay checks hosting status before advancing. If the host confirms inactivity, the Relay publishes that status and saves the original frame for replay. A later account event can repeat the status. A second cursor expiry invalidates any outstanding destination, status or snapshot response from the first recovery.

On reactivation, the [AppView](../appview/README.md) keeps the account hidden until the Relay reconciles its repository. A changed head produces one verified commit with the net changes. An unchanged head produces a `#sync` confirmation carrying the saved signed block. If the provider sends no follow-up frame or repeats the saved root, the background worker checks the current export before publishing a confirmation. A failed check leaves the account hidden.

## Replay and recovery

A commit for an unconfigured DID stops that provider. Other providers keep running. Each reconnect requests the last committed upstream cursor. The PDS can start with the next event or replay the saved event once. If the replay changes any part of the event or repeats the same sequence again, the Relay stops following that source and keeps its last good checkpoint.

The Relay’s own stream includes the event at the requested cursor. A cursor beyond the end of the log returns `FutureCursor`. The [AppView](../appview/README.md) checks the saved sequence and either the commit CID or the complete account or sync payload before it resumes indexing.

A `#sync` reset carries one signed commit in a CAR. Before downloading a snapshot, the Relay saves the verified reset frame. After interruption and key rotation, only the exact same frame from that provider at that sequence can reuse this verification. Advancing the provider cursor clears covered frames. The Relay checks the block hash, DID and revision. If the CID matches the saved head, the Relay reuses the earlier signature verification so the same block can replay after key rotation. It advances only the upstream cursor and keeps any snapshot check pending after a move, reactivation or expiry. For a different CID, the Relay verifies the signature with the current key. A newer head triggers a snapshot download for that DID. During snapshot recovery, an older reset can describe a revision the Relay has already passed. The Relay verifies that signed reset and advances only the provider cursor. Outside recovery an older reset stops the provider, as does a conflicting head at the saved revision.

After `OutdatedCursor`, the Relay marks every account on that provider for recovery. It checks `com.atproto.sync.getRepoStatus` before processing retained writes, including for accounts last seen as inactive. If the current host returns the declared `RepoNotFound` error, the Relay marks the account inactive without claiming a reason. On upgrade it checks hosting status for any unfinished recovery from before account events were supported. Status changes recovered this way receive a Relay sequence without advancing the provider cursor. A background worker also checks quiet accounts for status changes and writes that have fallen out of the replay window. It can publish a quiet account's verified snapshot without moving the provider cursor. Such a log entry has a Relay sequence and no upstream sequence. If a retained event later repeats the recovered head, the Relay advances only the provider cursor. When the next commit for a marked account arrives or a commit chain breaks, the Relay fetches the current full snapshot via `com.atproto.sync.getRepo`. It verifies the signature and complete tree, derives the net creates, updates, and deletes since the saved head, and waits for an upstream event with the same CID and revision.

If a write arrives during the download, the snapshot can be ahead of the reset. The Relay waits for the matching stream event and publishes one net transition. It saves the snapshot, upstream cursor, and recovered event in one transaction. If interrupted, it resumes at the last saved boundary and downloads any pending snapshot again. The AppView indexes that event through the usual stream. Recovery caps the download at 16 MiB and the emitted transition at 200 operations and a 2 MB diff. Invalid proofs stop that source at its last good cursor. [AT Protocol sync](https://atproto.com/specs/sync)

Run `bun run test` here to exercise interleaved accounts, independent reconnects, database migration, rollback, and signature and operation validation. See the [AppView](../appview/README.md) for the indexing rules and the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md#appview-implementation-slice) for how the index resumes after a restart.
