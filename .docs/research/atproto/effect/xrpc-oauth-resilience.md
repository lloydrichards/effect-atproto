---
type: Experiment
title: XRPC nonce challenges and interrupted token rotation
description: Direct and generated XRPC fixtures compare DPoP nonce retry, refresh interruption, and failure to save a rotated token pair.
tags:
  - effect
  - oauth
  - dpop
  - xrpc
sources:
  - id: oauth
    resource: https://atproto.com/specs/oauth#demonstrating-proof-of-possession-dpop
    title: AT Protocol OAuth DPoP profile
  - id: issuer-nonce
    resource: https://www.rfc-editor.org/rfc/rfc9449.html#section-8
    title: Authorization server nonce challenge
  - id: pds-nonce
    resource: https://www.rfc-editor.org/rfc/rfc9449.html#section-9
    title: Resource server nonce challenge
  - id: rotation
    resource: https://atproto.com/specs/oauth#tokens-and-session-lifetime
    title: AT Protocol token rotation and locking
  - id: effect
    resource: https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/Effect.ts#L8071
    title: Effect 4.2.0 interruption masking
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/compare-oauth-resilience.ts
    title: Side-by-side nonce and persistence failure runner
  - id: session
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/fake-oauth.ts
    title: Fake OAuth nonce and refresh state handling
---

# XRPC nonce challenges and interrupted token rotation

The archived `compare-oauth-resilience.ts` harness ran on Bun 1.4.2 with Effect 4.2.0.[^probe]

Both XRPC clients use the shared [fake session transport](xrpc-oauth-replay.md). The harness models separate PDS and issuer origins, a single-use synthetic refresh grant, and a persistence callback backed by a fixture `Ref`. Deferred gates place interruption at the issuer and persistence boundaries without elapsed-time assumptions. Opaque fixtures stand in for nonces and proofs. The run measures behavior within one process.[^probe][^session]

## Nonce challenges

The issuer signals `use_dpop_nonce` in a 400 JSON response. The PDS signals it in the DPoP challenge on a 401. Both carry `DPoP-Nonce`. A token exchange can resend the same form body with a new proof after the nonce challenge. An XRPC retry still needs a fresh request body when the original source was consumed. The AT Protocol profile requires nonce tracking per server and session and rejection of a proof-bearing response that lacks the nonce header.[^issuer-nonce][^pds-nonce][^oauth]

| Fixture                                                             | Result on both clients                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDS challenge, followed by an expired token and an issuer challenge | The PDS retry used the PDS nonce. The first issuer attempt had no issuer nonce and the retry used the issuer's challenge value with the same form body. Only one grant was redeemed. The XRPC replay after refresh used the latest PDS nonce and the rotated access token. |
| New nonces returned on success                                      | Later PDS calls and a later token exchange each used their own server's last observed nonce. Each dispatch had a distinct fixture proof.                                                                                                                                   |
| Missing nonce or repeated challenge                                 | A missing nonce failed the response. An issuer success with the header missing left the grant outcome unusable to the session and blocked subsequent calls. Repeated challenges exhausted one nonce retry at either server.                                                |
| PDS challenges an upload after reading the body                     | A fresh source was opened for the retry and sent the same bytes. A one-shot upload stopped after its first attempt. Neither case triggered refresh.                                                                                                                        |

The fake client caches by origin within the session. The combined case exercises one resource nonce retry and one issuer nonce retry within a token refresh. Same-origin issuer/PDS deployments and overlapping responses carrying different opaque nonces need separate fixtures. The upload replay relies on the fixture's pre-handler rejection marker as in the earlier comparison.[^probe][^session]

## Refresh interruption and persistence

| Fixture                                                                              | Result on both clients                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Issuer consumes the old refresh token, then interruption arrives before the response | The owner exited interrupted and the HTTP attempt was aborted. The queued caller received `SessionBlocked` with `refresh-unconfirmed`. Later authenticated calls stopped before dispatch. The issuer received one submission.                                                                        |
| Rotated pair decoded, then interruption arrives during save                          | The save continued to acknowledgement and published the pair before releasing the refresh lock. The interrupted caller issued no XRPC replay. A subsequent caller used the persisted replacement pair without another refresh.                                                                       |
| Save reports an error before writing, or writes and loses the acknowledgement        | The triggering caller received `TokenSaveFailed`. The session published neither pair for further calls and reported `SessionBlocked` with `save-failed`. The simulated store contained the old pair in the first case and the rotated pair in the second. Neither case sent another refresh request. |

The prototype leaves the network exchange interruptible. Once the replacement pair has decoded, a masked region protects save and publication from caller interruption. Masking protects that transition within the running process. It cannot make the issuer's rotation and the local store write atomic. The fail-closed state is in memory, so restart behavior and recovery after an uncertain store acknowledgement are still open. Replaying the old grant without establishing the issuer's outcome would conflict with the single-use token model.[^probe][^session][^effect][^rotation]

[^oauth]: [AT Protocol OAuth DPoP profile](https://atproto.com/specs/oauth#demonstrating-proof-of-possession-dpop)

[^issuer-nonce]: [RFC 9449 authorization server nonce challenge](https://www.rfc-editor.org/rfc/rfc9449.html#section-8)

[^pds-nonce]: [RFC 9449 resource server nonce challenge](https://www.rfc-editor.org/rfc/rfc9449.html#section-9)

[^rotation]: [AT Protocol token rotation and locking](https://atproto.com/specs/oauth#tokens-and-session-lifetime)

[^effect]: [Effect 4.2.0 interruption masking](https://github.com/Effect-TS/effect/blob/effect%404.2.0/packages/effect/src/Effect.ts#L8071)

[^probe]: Side-by-side fixture runner in the archived `xrpc/compare-oauth-resilience.ts`.

[^session]: Fake OAuth session in the archived `xrpc/fake-oauth.ts`.
