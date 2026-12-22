---
type: Experiment
title: XRPC session routing, token refresh, and replay
description: A fake OAuth session compares PDS routing, concurrent token renewal, and body replay for direct and generated clients.
tags:
  - effect
  - xrpc
  - oauth
  - retry
sources:
  - id: oauth
    resource: https://atproto.com/specs/oauth#tokens-and-session-lifetime
    title: AT Protocol OAuth token lifetime and refresh coordination
  - id: xrpc
    resource: https://atproto.com/specs/xrpc#service-proxying
    title: AT Protocol PDS service proxying
  - id: http-retry
    resource: https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2
    title: HTTP retry and idempotency semantics
  - id: refresh
    resource: https://www.rfc-editor.org/rfc/rfc6749.html#section-6
    title: OAuth refresh-token exchange and replacement
  - id: create-record
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/repo/createRecord.json
    title: Pinned createRecord Lexicon
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/compare-oauth.ts
    title: Side-by-side routing and replay assertions
  - id: fake-session
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/fake-oauth.ts
    title: Fake session and per-attempt replay boundary
---

# XRPC session routing, token refresh, and replay

The [buffered](xrpc-client.md) and [streaming](xrpc-streaming.md) prototypes use a shared `HttpClient` boundary. This replay supplies the same fake session to both paths. The session checks the final resolved origin before attaching authorization, sees a recognized challenge before endpoint-specific decoding, and scopes each attempt. The caller supplies the operation factory so an authorized replay can build a fresh request and body.[^fake-session][^probe]

## Original setup

The archived `compare-oauth.ts` harness ran on Bun 1.4.2 with Effect 4.2.0.[^probe]

The script uses a pre-resolved PDS, an independent token endpoint, and an anonymous app-service origin on reserved `.test` hosts. In-memory handlers stand in for the network, issuer, and PDS. Tokens are fixture strings. The fixture proof records a unique sequence, method, and destination. A synthetic header marks rejections the fixture guarantees occurred before the handler ran. This runner covers the session handoff, request construction, and retry policy. The [resilience runner](xrpc-oauth-resilience.md) exercises nonce challenges, interruption, and save failures using the same fake session.[^probe][^fake-session]

## Routing and refresh

| Case                                             | Result on both paths                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public and proxied reads                         | The anonymous client called the app-service origin without authorization or proxy headers. The session sent the proxied call to its PDS with the service DID and fragment in `atproto-proxy`. A deliberately wrong origin failed before the transport saw it.                                              |
| Two requests challenged on the same access token | Both first attempts reached the PDS with the old token. One refresh request went to the token endpoint with the previous refresh token in the form body. Both replays used the replacement access token. The next rotation used the replacement refresh token. Each dispatch got a distinct fixture proof. |
| Authorization or refresh failure                 | A generic 401 did not trigger token renewal. An issuer `invalid_grant` stopped the operation before replay. When the replacement token was rejected too, the caller received that error after one refresh and one replay.                                                                                  |

The PDS is the destination for the account's access token, including when a service is reached through PDS proxying. The token endpoint has its own destination. An in-process lock and a credential snapshot check collapse concurrent challenges against the same pair, while storing the replacement pair together prevents reusing the rotated refresh token on the next exchange. This probe models one process. A shared store and coordination across workers would need their own test.[^oauth][^xrpc][^refresh][^probe]

## When the harness replays

| Operation and first outcome                                                                     | Body source                          | Observed policy                                                                                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Read-only query, response lost                                                                  | No request body                      | Sent the operation once more with the current credentials. The transport error did not trigger refresh.          |
| JSON procedure, confirmed pre-handler token rejection                                           | Rebuilt from the same input          | Refreshed once and sent identical JSON on the second attempt. The fixture applied the operation once.            |
| Streaming upload, confirmed pre-handler token rejection after the first body was consumed       | New one-shot byte source per attempt | Refreshed once and sent the same bytes from a second source. Two source opens and one application were observed. |
| Streaming upload, confirmed rejection, one-shot input                                           | One source available                 | Surfaced the auth rejection after one send.                                                                      |
| Streaming upload, auth challenge without confirmation the handler stayed untouched              | Fresh source available               | Surfaced the auth rejection after one send.                                                                      |
| `createRecord` without a supplied record key, response lost after the fixture applied the write | Reconstructible JSON                 | Surfaced the transport error after one send and one application.                                                 |

Replay requires an operation-level reason and a reproducible request. A fresh stream solves the body problem. A read can qualify through its semantics, and a procedure can qualify when there is reliable evidence of rejection before application. An ambiguous mutation needs endpoint-specific reconciliation or an idempotency guarantee. In the harness that distinction sits above endpoint encoding, and challenge classification sits underneath both decoders. Any production rule for declaring a rejection safe needs evidence from the actual OAuth/resource-server contract. The fixture marker is local to the experiment.[^http-retry][^create-record][^probe][^fake-session]

See [AT Protocol OAuth](../protocol/oauth.md) for the protocol requirements and [research questions](../research-questions.md) for the remaining SDK design choices.

[^oauth]: [AT Protocol OAuth token lifetime and refresh coordination](https://atproto.com/specs/oauth#tokens-and-session-lifetime)

[^xrpc]: [AT Protocol PDS service proxying](https://atproto.com/specs/xrpc#service-proxying)

[^http-retry]: [HTTP retry and idempotency semantics](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2)

[^refresh]: [OAuth refresh-token exchange and replacement](https://www.rfc-editor.org/rfc/rfc6749.html#section-6)

[^create-record]: [Pinned createRecord Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/repo/createRecord.json)

[^probe]: Routing and replay assertions in the archived `xrpc/compare-oauth.ts`.

[^fake-session]: Fake session in the archived `xrpc/fake-oauth.ts`.
