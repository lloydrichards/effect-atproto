# Personal Data Server

Effect HTTP scaffold for the service that will own each test account’s repository. The two-PDS demo runs one copy of this app for each account.

## Run

Run `bun run dev` here to start both local instances. `bun run dev:a` starts [PDS A](http://127.0.0.1:9001/health). `bun run dev:b` starts [PDS B](http://127.0.0.1:9002/health). `GET /health` reports which instance answered.

For a custom instance, copy [.env.example](.env.example) to `.env`, set `HOST`, `PORT`, and `PDS_INSTANCE`, then run `bun run start`. Set a different port when running alongside the default instances.

## Protocol integration

Compose the shared XRPC server handlers in `src/index.ts`. The PDS will authorize account writes, serve record and repository reads, and publish signed repository updates on `com.atproto.sync.subscribeRepos`. Each instance will have its own account data and signing keys. The [Relay](../relay/README.md) follows both PDS origins. See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md).
