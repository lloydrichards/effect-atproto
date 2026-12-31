---
okf_version: "0.3"
---

# Effect AT Protocol stack research

## Start here

- [Network services](protocol/network-services.md) - Choose the service that handles a record, a feed or a stream of updates.
- [AT Protocol for frontend engineers](getting-started.md) - Find the SDK introduction and the demo walkthrough.

## Design and prior findings

- [Two-PDS proof of concept](two-pds-proof-of-concept.md) - Compare the local composer with the [read-only showcase](two-pds-proof-of-concept.md#read-only-showcase) and check [mixed-server replay](two-pds-proof-of-concept.md#mixed-server-replay) against a clean rebuild.
- [Agreed XRPC API](effect/xrpc-api-design.md) - Share descriptors across the explicit-origin client, server handlers, and streams.
- [First end-to-end XRPC slice](effect/public-xrpc-api.md) - Run the unary client and server together through the in-process HTTP router.
- [Agreed OAuth client API](effect/oauth-client-api-design.md) - Sign in, bind a client, recover a rotated session, and sign out.
- [Reference OAuth experiment](effect/oauth-reference-spike.md) - Run a browser login, refresh, and revocation against the published PDS.
- [Research questions](research-questions.md) - Experiments for the two-PDS demo and open questions about shared protocol code.
- [Signed repository export](effect/signed-repo-export.md) - Write a signed post in TypeScript and verify the CAR in Rust.
- [Repository writes and sync events across restart](effect/signed-repo-restart.md) - Kill the writer before it saves the sync event and compare the saved repo with stream replay.
- [Concurrent account writes on one PDS](effect/concurrent-pds-restart.md) - Trace the shared cursor through concurrent writes, process death and a large SQLite restore.
- [Effect SDK coverage and migration priorities](sdks/effect-coverage.md) - Find the 0.4.0 entry points, measured Lexicon coverage and next steps for each app.
- [Lexicon open union probe](lexicon-open-union-probe.md) - A runnable Effect Schema experiment for discriminators and unknown fields.

## Investigation tracks

- [AT Protocol](protocol/index.md) - Reference notes on network services, identity, accounts, data, requests, sign-in, synchronization, and Spaces.
- [TypeScript SDKs](sdks/index.md) - The official Lex libraries and legacy API, atcute, and the design tradeoffs between them.
- [Effect precedents](effect/index.md) - Protobuf, GraphQL, HTTP clients and scoped streams studied at Effect 4.2.0.
