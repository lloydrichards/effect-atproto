# Relay

Effect HTTP scaffold for the process that will aggregate repository events from both PDSes.

## Run

Run `bun run dev` here and open [http://127.0.0.1:9003/health](http://127.0.0.1:9003/health). The response reports the configured PDS origins. Copy [.env.example](.env.example) to `.env` to change the listen address or the comma-separated `PDS_ORIGINS` list.

## Protocol integration

`src/index.ts` owns the Relay runtime configuration. Compose the upstream subscriptions and downstream `com.atproto.sync.subscribeRepos` route here when the shared stream API is ready. The Relay will verify incoming repository updates, keep a separate resume position for each PDS, and serve an ordered stream with its own cursor for the [AppView](../appview/README.md). See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md).
