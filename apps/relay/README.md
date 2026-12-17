# Relay

The Relay verifies signed repository updates from two local PDSes and publishes one public event stream.

## Run

Run `bun run dev` here and open [http://127.0.0.1:9003/health](http://127.0.0.1:9003/health). With no repository bindings configured, the app serves the scaffold health route. Copy [.env.example](.env.example) to `.env` to change the listen address or the health route's default PDS origins.

## Enable the public repo stream

Start both [PDS instances](../pds/README.md#enable-protected-writes-and-public-repo-events) with test accounts. Set `RELAY_SOURCES` to a JSON list of two `{ origin, did, signingKey }` entries. Use each account's DID and the **public** signing key DID printed by that PDS. Set `RELAY_DB` to a writable SQLite path. Keep the same database, origins, accounts, and signing keys across restarts.

With those variables set, run `bun run dev`. Connect to `ws://127.0.0.1:9003/xrpc/com.atproto.sync.subscribeRepos?cursor=0` to replay verified commits and follow new ones. Leave the cursor out to follow only new commits. Downstream clients save the Relay's cursor. The Relay separately saves one upstream cursor for each PDS.

The Relay verifies the signed CAR diff and previous repo head before publishing. During a disconnect it keeps following the other PDS. Each reconnect starts from the last committed upstream cursor and ignores an identical replay of that boundary event. If verification fails or the upstream reports that history is unavailable, the affected source stops at its last good cursor. This slice expects each test PDS to retain history from the initial commit.

Run `bun run test` here to exercise both PDS connections, independent reconnects, replay across a Relay restart, and signature and operation validation. See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md) for how the [AppView](../appview/README.md) will consume the combined stream.
