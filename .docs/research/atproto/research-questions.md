---
type: Research
title: Research questions for the Effect AT Protocol stack
description: Experiments for the two-PDS demo and open questions about shared Effect protocol code.
status: draft
sources:
  - id: ui
    resource: https://effect.website/blog/effect-ui
    title: Effect UI in Effect 4.2
---

# Research questions for the Effect AT Protocol stack

Use the [agreed XRPC API](effect/xrpc-api-design.md) and [agreed OAuth client API](effect/oauth-client-api-design.md) as the starting point. The [two-PDS proof of concept](two-pds-proof-of-concept.md) gives the demo these choices support.

## API decisions before implementation

### Finalize the XRPC API

The [end-to-end XRPC slices](effect/public-xrpc-api.md) use Effect HTTP for JSON, empty responses, and streamed bytes, and Effect sockets for public subscriptions. In-process tests exercise shared descriptors, routing, typed messages, cancellation, and cursor replay. The [agreed XRPC design](effect/xrpc-api-design.md) records the shared contract.

### Before each extension

| Extension                    | Question to settle                                                                                                                                                                                                                        | Evidence to verify                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Protected server handlers    | The [unary authorization slice](effect/public-xrpc-api.md#protected-unary-requests) supplies a request-local account and uses an injected verifier. Decide how optional credentials and middleware composition fit later.                 | Extend verification beyond the local test account used by the first PDS slice.                                                                                                                                                                                                                                                                                                                                                                             |
| Streaming HTTP bodies        | [Core byte bodies](effect/public-xrpc-api.md#streaming-http-bodies) validate media types and close the attempt when the body stops. Settle the session body opener.                                                                       | Confirm that session replay closes a rejected attempt and that the caller owns a successful download across deployment HTTP adapters.                                                                                                                                                                                                                                                                                                                      |
| WebSocket subscriptions      | The first PDS slice serves public repo streams. [Authenticated subscriptions](effect/oauth-client-api-design.md#deferred-authenticated-subscriptions) are deferred.                                                                       | If a private feed is needed, verify a real `401` nonce challenge, a nonce on `101`, and connection cleanup at session expiry.                                                                                                                                                                                                                                                                                                                              |
| Session transport and replay | Choose the hook between core XRPC and the session client. Decide which verified challenges establish pre-handler rejection for mutations, the retry budgets, and the typed errors for exhausted or unsafe replay.                         | The [reference OAuth experiment](effect/oauth-reference-spike.md) exercised issuer and PDS nonce challenges, real refresh, and bodyless reads. Test replay of mutations against the real PDS, PDS migration, and redirect handling.                                                                                                                                                                                                                        |
| Login, storage, and sign-out | Choose the first runtime and whether it uses an upstream OAuth adapter. Settle which store operations share a transaction, how the app binds the callback to the initiating browser, and the scope that owns refresh and bounded cleanup. | The [reference experiment](effect/oauth-reference-spike.md#sign-out-during-refresh) exercised a DID-based browser login, SQLite restore, and sign-out with a late refresh both within and after the cleanup budget. Test process death during callback claim, refresh commit, and sign-out. Verify lost commit acknowledgements, a revocation already on the wire when cleanup times out, and coordination if more than one runtime can restore a session. |

These later topics can follow the first unauthenticated JSON slice. Start with questions that change its public request and handler types. Use standalone experiments where behavior is uncertain. Record the package and fixture revisions, exact invocation, observed result, and scope of each conclusion.

## Research for the two-PDS demo

The [first PDS slice](two-pds-proof-of-concept.md#first-implementation-slice) now signs protected text-post writes and serves their public repo events from two local instances. Continue with repository verification and synchronization. An independent consumer can check that the stored record and sync event follow AT Protocol. The timeline shows that our four components work together. The identity, server API, and UI probes can use test data while that work proceeds.

### Can the PDS write a repository another tool can verify?

The [signed repository export spike](effect/signed-repo-export.md) verified a text-post commit and a complete CAR across independent TypeScript and Rust libraries. The [restart spike](effect/signed-repo-restart.md) tested process death before event persistence. Saving the repository state and the event in one SQLite transaction kept them consistent after restart. The [concurrent write spike](effect/concurrent-pds-restart.md) verified that two accounts can share one sequence and that replay reaches both heads after writer contention and a crash. See [repositories](protocol/repositories.md).

### Can the Relay recover updates from either PDS independently?

Replay reference `subscribeRepos` frames from two sources with overlapping sequence numbers. Drop one connection, send an update on the other, and reconnect with a repeated boundary event. Test an expired cursor and recovery from a `getRepo` export. Check that each upstream resumes from its own saved position and that a downstream consumer can resume the Relay's combined stream. See [synchronization](protocol/synchronization.md) and [Effect streams](effect/streams-and-resources.md).

### How will the two accounts resolve and authorize a write?

Compare local test identities with a resolvable `did:web` or `did:plc` setup. Check that one client resolves both handles and contacts the matching PDS for each. Verify that a PDS rejects a write to account B made with account A's authorization. Decide whether the demo starts with pre-established test sessions or includes browser sign-in. The [reference OAuth experiment](effect/oauth-reference-spike.md) verifies a real round trip for one DID. If the demo includes sign-in, extend discovery and authenticated routing to both PDSes. The [PDS walkthrough](pds-walkthrough.md) covers public discovery. The [fake-session fixtures](effect/xrpc-oauth-resilience.md) cover client refresh and nonce behavior. See [identity](protocol/identity.md) and [OAuth](protocol/oauth.md).

### Can an independent client call the server endpoints?

Try the version-matched Effect `HttpApi` server and direct HTTP handlers for `createRecord` and `getRecord`. Compare the request fields, response, content type, and XRPC error envelope with the Lexicons and a reference client. Reuse the fixtures from the [XRPC client comparison](effect/xrpc-client.md) to check the server side of the same requests. See [XRPC](protocol/xrpc.md).

### Can the AppView index a post and resume without duplicating it?

Feed a small Relay fixture into an index. Apply a repeated event and create, update, and delete operations. Interrupt between writing a row and saving progress. Verify the same timeline after replay, including stable order when timestamps match. Specify the feed response fields and decide whether an existing Bluesky query fits or the demo needs its own Lexicon. See [network services](protocol/network-services.md) and [synchronization](protocol/synchronization.md).

### Can `effect/ui` compose and read a post against these contracts?

Build a small page against fixture services on the pinned Effect release. Verify account switching changes write destinations, publish success can precede feed visibility, and a failed request gives the user a clear state. Record which experimental APIs and browser behaviors the page depends on.[^ui] See the [Effect SDK design map](effect-sdk-map.md).

## Shared protocol research

The [Effect SDK design map](effect-sdk-map.md) describes the client, schema, authentication, and stream interfaces that these experiments inform. Fixture replay or a local fake transport can isolate those choices from the four services.

### Unary client and schema generation

1. **How much XRPC policy can generated `HttpApi` reuse?** The [buffered transport comparison](effect/xrpc-client.md) found parity on repeated keys, a JSON procedure, an empty HTTP 200, and buffered bytes. Defaults, success MIME enforcement, and status-independent error handling require additional policy. The [streaming comparison](effect/xrpc-streaming.md) adds per-call media type and request ownership to the evaluation. Test how these policies compose with authenticated calls and a fresh body source when replay is permitted. See [XRPC](protocol/xrpc.md).
2. **Where should Lexicon validation live?** Run both a generated Schema value and an existing validator behind an Effect boundary against one cross-NSID reference, an open union with an unknown member, a field that is required but nullable, and format and length edge cases. Compare acceptance, decoded values, and type inference. Start with the [open union probe](lexicon-open-union-probe.md) and the common fixture suite referenced in the [SDK comparison](sdks/sdk-comparison.md). [Lexicon](protocol/lexicon-and-data-model.md) owns the expected semantics. [Effect GraphQL generation](effect/graphql-codegen.md) supplies an example of progressive adoption through generated values.
3. **What should users need to import?** Compare the same two operations exposed as endpoint modules, a generated namespace, or a service built from a small descriptor collection. Measure cold import and generated size for one endpoint and a full application catalog. Try adding one custom Lexicon without modifying the client runtime. See the [official Lex SDK](sdks/official-lex-sdk.md) and [atcute](sdks/atcute.md).

### Routing and authenticated calls

1. **Can routing and session failures be diagnosed independently?** The [fake-session comparison](effect/xrpc-oauth-replay.md) verifies the origin boundary with a pre-resolved PDS and a service proxy. Extend the fixtures to a migrated account, a mismatched asserted handle, and stale cached identity. See [identity](protocol/identity.md) and [XRPC](protocol/xrpc.md).
2. **Can the reference OAuth components fit the Effect boundaries?** The [reference OAuth experiment](effect/oauth-reference-spike.md) exercised `OAuthServerAgent` and `OAuthVerifier` behind Effect. Compare the resource signing and retry seams with the [routing and replay](effect/xrpc-oauth-replay.md) and [nonce and rotation](effect/xrpc-oauth-resilience.md) fixtures. Extend persistence coverage to shared workers, process restart, and recovery when a store writes the pair but its acknowledgement is lost. Use the [OAuth profile](protocol/oauth.md) for the required behavior.

### Binary data and streaming

1. **What value do existing codecs give us?** Compare known CAR and CBOR fixtures for byte fidelity, content addressing, and error reporting before choosing any local parser. Use [repositories](protocol/repositories.md) to define verification and [Effect Protobuf/OTLP](effect/protobuf-otlp.md) for a precedent in separating a binary codec from transport.
2. **How should a consumer resume safely?** Replay a synthetic frame sequence with a mid-stream disconnect, duplicate delivery, invalid cursor, and slow consumer. Capture when the socket releases, when the consumer acknowledges progress, and whether resync is explicit. Test firehose and Jetstream cursor semantics separately. See [synchronization](protocol/synchronization.md) and [Effect streams](effect/streams-and-resources.md).

[^ui]: [Effect UI in Effect 4.2](https://effect.website/blog/effect-ui).
