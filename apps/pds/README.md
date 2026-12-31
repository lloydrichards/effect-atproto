# Personal Data Server

Effect HTTP server for signed test repositories. The two-PDS demo starts a separate process for each account.

## Host multiple accounts in one process

The [PDS host Layer](src/pds/Repository.ts) accepts a nonempty list of accounts. Provide one SQLite client for the host and one signing key per DID. Mount `PdsRoutes` with that host and an account verifier. The [loopback tests](test/Pds.test.ts) use separate bearer credentials for Alice and Bob. A credential that matches both accounts fails authentication.

The host resolves a record request by DID or handle and checks write access against the resolved DID. Each account has its own signed head and current blocks. SQLite commits the head, changed blocks, record index and public event together. Subscribers resume from a single host cursor across accounts. The first successful startup fixes the set of DIDs for that database. Reopen it with exactly those accounts and keys, in any order. Another connection cannot add or drop an account.

Use a fresh test database for the block store. The environment variables below configure one account per process. The in-memory OAuth issuer still serves a single account. Keep public accounts on the reference PDS pending review.

## Back up and restore a host

Point reads and writes load blocks on demand. Pages seek through an index of record keys and check each returned CID against the signed tree. Deletion collects a record block once no path references it. The public event history retains earlier diffs. For `getRepo`, SQLite reads a consistent set of blocks and releases its transaction before the PDS encodes the full CAR in memory.

When two writers compete for the same head, a stale `swapCommit` returns `InvalidSwap`. An unpinned write that loses the race returns `RepoBusy`. Read the current state before retrying.

Call `yield* host.backup(filename)` on the local `PdsHost` service outside a transaction. SQLite writes a consistent copy of the whole host with `VACUUM INTO`. Use a new filename. Keep signing keys and account configuration separately.

To restore, copy the completed backup to a fresh database path with no WAL or other sidecar files. Start the host there with the original DIDs and signing keys. At startup the host walks each repository tree and compares its paths and CIDs with the SQLite index. It checks for missing record blocks without loading their contents. If an index entry is missing or inconsistent, use an intact backup. Do not edit the index or clear its dirty flag by hand.

### Reconnect consumers after a restore

Pause writes and downstream consumers before switching databases. Check the restored heads and replay the host sequence. The backup contains events only through its last committed sequence.

A subscriber that saved cursor 105 cannot resume against a backup ending at 100. The PDS returns `FutureCursor`. New writes could reuse 101 through 105 for different commits. A cursor alone cannot distinguish those histories.

For each downstream consumer, restore a matching checkpoint and repository state from the same history, or rebuild that provider's state from cursor `0`. Reconcile the Relay and any AppView projections before resuming writes. Resetting only the cursor leaves records from discarded commits in place.

### Exercise recovery

Run `bun run --cwd apps/pds test` for the crash tests. A child process pauses before or after committing a write. The test kills it, reopens the database and checks both signed repositories and the next event sequence.

Run `bun run --cwd apps/pds test:storage` from the workspace root for the large restore test. It creates 7,000 posts across 35 batches, backs up two accounts, changes the source and restores a separate copy. It checks point reads, pagination, a conditional delete and replay, then reopens the copy and verifies both CARs with `@atproto/repo`.

On Linux x86-64 with Bun 1.4.2, Alice's final CAR was 19,777,287 bytes (18.86 MiB). The test reads process-wide resident memory and its high-water mark from `/proc/self/status` when available. Measurements include Vitest, the SDK and SQLite.

| Stage                         | RSS (MiB) | Peak so far (MiB) |
| ----------------------------- | --------: | ----------------: |
| Empty host                    |       182 |               182 |
| Populated host                |       369 |               384 |
| Backup                        |       391 |               395 |
| Reopen restored copy          |       335 |               395 |
| Point reads and two pages     |       335 |               395 |
| Delete                        |       335 |               395 |
| Full exports and verification |       427 |               427 |

These figures describe one run. Garbage collection and generated keys vary between runs. The Relay's 16 MiB recovery limit still applies.

## Run

Use `bun run dev` from the workspace root for the [full demo](../../.docs/agents/alchemy.md). The commands below run this app on its own.

Run `bun run dev` here to start both local instances. `bun run dev:a` starts [PDS A](http://127.0.0.1:9001/health). `bun run dev:b` starts [PDS B](http://127.0.0.1:9002/health). `GET /health` reports which instance answered.

For a custom instance, copy [.env.example](.env.example) to `.env`, set `HOST`, `PORT`, and `PDS_INSTANCE`, then run `bun run start`. Set a different port when running alongside the default instances.

## Enable browser OAuth and public repo events

Start Alice's PDS from `apps/pds` with a repository file, a signing key, and an issuer port. Set a disposable password of at least eight characters. Enter that password on the issuer's sign-in page.

```sh
export PDS_DB=/tmp/effect-oauth-alice.sqlite
export PDS_SIGNING_KEY="$(bun -e 'import { Secp256k1Keypair } from "@atproto/crypto"; const key = await Secp256k1Keypair.create({ exportable: true }); console.log(Buffer.from(await key.export()).toString("hex"))')"
export PDS_HANDLE=alice.test
export PDS_OAUTH_PORT=9101
export PDS_PASSWORD="$(openssl rand -hex 16)"
printf 'Alice test password %s\n' "$PDS_PASSWORD"
bun run dev:a
```

In a separate terminal repeat the setup for `bob.test` using a new database, signing key, password, issuer port `9102`, and `bun run dev:b`. Use the account DID and public signing key DID printed by the PDS to configure the Relay. Alice's account DID is `did:web:localhost%3A9001` and Bob's is `did:web:localhost%3A9002`. Keep these ports and signing keys when reopening the repository files.

The PDS serves the public handle lookup, DID document, and OAuth resource metadata on its app port. The official provider hosts sign-in and consent on the issuer port. It keeps authorization state in memory, so a restarted issuer requires a new sign-in. The browser uses HTTP loopback during this demo. Set `CLIENT_ORIGIN` on the PDS and AppView if the client runs on a different loopback port.

## Enable protected writes and public repo events

For direct HTTP tests, supply these four settings instead of the browser OAuth settings. Use a different DID, SQLite file, signing key, and write token for each instance.

```sh
export PDS_DB=/tmp/effect-pds-alice.sqlite
export PDS_DID=did:plc:aaaaaaaaaaaaaaaaaaaaaaaa
export PDS_WRITE_TOKEN="$(openssl rand -hex 32)"
export PDS_SIGNING_KEY="$(bun -e 'import { Secp256k1Keypair } from "@atproto/crypto"; const key = await Secp256k1Keypair.create({ exportable: true }); console.log(Buffer.from(await key.export()).toString("hex"))')"
bun run dev:a &
```

Use the same signing key and DID when restarting with that database. To configure the second account, use a separate terminal and run `bun run dev:b` with its own settings. The startup log includes the public signing key DID for verifying events.

```sh
curl --fail-with-body http://127.0.0.1:9001/xrpc/com.atproto.repo.createRecord \
  -H "Authorization: Bearer $PDS_WRITE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"repo\":\"$PDS_DID\",\"collection\":\"app.bsky.feed.post\",\"record\":{\"\$type\":\"app.bsky.feed.post\",\"text\":\"Hello from the local PDS\",\"createdAt\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}}"
```

An unauthenticated WebSocket to `/xrpc/com.atproto.sync.subscribeRepos?cursor=0` replays committed events and waits for new ones. Omit the cursor to follow new commits. Save resume cursors per PDS origin. Run `bun run test` here to verify writes, signed events, replay after restart, and rollback when event storage fails.

Browser writes are allowed from `http://127.0.0.1:3000` by default. Set `CLIENT_ORIGIN` to the frontend's exact origin if it runs on another host or port. See the [browser demo](../client/README.md).

## Batch post writes

`com.atproto.repo.applyWrites` accepts 1 to 200 text post writes with distinct paths. Creates can omit the TID. Updates and deletes need an existing post and full write access. Pass `swapCommit` to require a specific head.

A successful batch returns results in request order and publishes one signed commit event. If any write fails, the repository head and event cursor stay unchanged.

## Edit and delete posts

Send authenticated `com.atproto.repo.putRecord` and `com.atproto.repo.deleteRecord` requests to the owning PDS. Both take `repo`, `collection`, and `rkey`. A put also takes the complete post record. Pass the record's current CID in `swapRecord` to detect a stale write. An unmatched precondition returns `InvalidSwap`. Without a precondition, put inserts or replaces the post and delete succeeds even when the post is already absent.

The browser requests `repo:app.bsky.feed.post` for all three write actions. Each changed repository commits its blocks and signed public event together.

## Read public records

After creating a post, use the last segment of its returned `uri` as `RECORD_KEY`. Pass your local DID as `repo`, or use the configured handle in OAuth mode. Both reads are public and return AT URIs with the account's DID.

```sh
curl --fail-with-body --get http://127.0.0.1:9001/xrpc/com.atproto.repo.getRecord \
  --data-urlencode "repo=$PDS_DID" \
  --data-urlencode 'collection=app.bsky.feed.post' \
  --data-urlencode "rkey=$RECORD_KEY"

curl --fail-with-body --get http://127.0.0.1:9001/xrpc/com.atproto.repo.listRecords \
  --data-urlencode "repo=$PDS_DID" \
  --data-urlencode 'collection=app.bsky.feed.post' \
  --data-urlencode 'limit=10'
```

Pass the record's `cid` to `getRecord` when you need to check that its current content matches the create response. `listRecords` defaults to 50 records in descending record-key order. Set `reverse=true` for ascending order. When a page returns a `cursor`, send it with the same repo, collection, and ordering to continue.

## Export a repository snapshot

The demo PDS reports its configured account as active via `com.atproto.sync.getRepoStatus`. Other DIDs return `RepoNotFound`. The Relay uses the public `com.atproto.sync.getRepo` endpoint to recover missing updates. It serves a full CAR v1 for the configured DID once the first commit is saved.

```sh
curl --fail-with-body --get http://127.0.0.1:9001/xrpc/com.atproto.sync.getRepo \
  --data-urlencode "did=$PDS_DID" \
  --output repo.car
```

See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md) for how the [Relay](../relay/README.md) will follow both PDS origins.

## Private container mode

The [Compose showcase](../../.docs/agents/compose.md) sets `PDS_PRIVATE_DEMO=true` to allow `HOST=0.0.0.0` with a fixed DID and bearer token on a private network. Leave this flag unset elsewhere. Keep the app port private. OAuth still requires loopback. Use the in-container presenter for writes.
