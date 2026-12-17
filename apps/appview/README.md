# AppView

Effect HTTP scaffold for the read side of the stack. The frontend will read its timeline here.

## Run

Run `bun run dev` here and open [http://127.0.0.1:9004/health](http://127.0.0.1:9004/health). The response reports the configured Relay origin. Copy [.env.example](.env.example) to `.env` to change the listen address or `RELAY_ORIGIN`.

## Protocol integration

Compose the Relay consumer and the public timeline handler in `src/index.ts`. The AppView will subscribe to the [Relay](../relay/README.md), store posts by AT URI, and serve a timeline through the shared XRPC server API. See the [two-PDS proof of concept](../../.docs/research/atproto/two-pds-proof-of-concept.md).
