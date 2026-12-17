# Personal Data Server

Effect HTTP server for each test account’s repository. The two-PDS demo runs one copy of this app for each account.

## Run

Run `bun run dev` here to start both local instances. `bun run dev:a` starts [PDS A](http://127.0.0.1:9001/health). `bun run dev:b` starts [PDS B](http://127.0.0.1:9002/health). `GET /health` reports which instance answered.

For a custom instance, copy [.env.example](.env.example) to `.env`, set `HOST`, `PORT`, and `PDS_INSTANCE`, then run `bun run start`. Set a different port when running alongside the default instances.

## Enable protected writes and public repo events

Supply all four repository settings to enable the XRPC routes. Use a different DID, SQLite file, signing key, and write token for each instance. The test-account verifier is available on loopback.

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

See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md) for how the [Relay](../relay/README.md) will follow both PDS origins.
