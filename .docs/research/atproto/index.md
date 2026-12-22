---
okf_version: "0.3"
---

# Effect AT Protocol stack research

## Start here

- [Interactive AT Protocol lessons](stack-walkthrough.md) - Build the three reports and follow a post through a simulation of the Effect stack.
- [AT Protocol for frontend engineers](getting-started.md) - Follow a post from the author's account to a feed, then see where Effect fits.
- [Read a public Bluesky profile](profile-walkthrough.md) - Run the same request with native Fetch and Effect in an interactive lesson.
- [Read a public post from its PDS](pds-walkthrough.md) - Resolve a handle and read its repository record with Fetch and Effect.

## Design and experiments

- [Two-PDS proof of concept](two-pds-proof-of-concept.md) - Compare the local composer with the [read-only showcase](two-pds-proof-of-concept.md#read-only-showcase) and check [mixed-server replay](two-pds-proof-of-concept.md#mixed-server-replay) against a clean rebuild.
- [Agreed XRPC API](effect/xrpc-api-design.md) - Share descriptors across the explicit-origin client, server handlers, and streams.
- [First end-to-end XRPC slice](effect/public-xrpc-api.md) - Run the unary client and server together through the in-process HTTP router.
- [Agreed OAuth client API](effect/oauth-client-api-design.md) - Sign in, bind a client, recover a rotated session, and sign out.
- [Reference OAuth experiment](effect/oauth-reference-spike.md) - Run a browser login, refresh, and revocation against the published PDS.
- [Research questions](research-questions.md) - Experiments for the two-PDS demo and open questions about shared protocol code.
- [Signed repository export](effect/signed-repo-export.md) - Write a signed post in TypeScript and verify the CAR in Rust.
- [Repository writes and sync events across restart](effect/signed-repo-restart.md) - Kill the writer before it saves the sync event and compare the saved repo with stream replay.
- [Concurrent account writes on one PDS](effect/concurrent-pds-restart.md) - Replay both accounts from one ordered stream after writer contention and a crash.
- [Effect SDK design map](effect-sdk-map.md) - Candidate boundaries for shared clients, codecs, and synchronization.
- [Effect SDK coverage and migration priorities](sdks/effect-coverage.md) - Compare official packages, measured Lexicon coverage and next steps for each app.
- [Lexicon open union probe](lexicon-open-union-probe.md) - A runnable Effect Schema experiment for discriminators and unknown fields.

## Investigation tracks

- [AT Protocol](protocol/index.md) - Reference notes on network services, identity, accounts, data, requests, sign-in, synchronization, and Spaces.
- [TypeScript SDKs](sdks/index.md) - The official Lex libraries and legacy API, atcute, and the design tradeoffs between them.
- [Effect 4.2.0](effect/index.md) - Source-matched precedents for Protobuf, GraphQL, HTTP clients, and scoped streams.
