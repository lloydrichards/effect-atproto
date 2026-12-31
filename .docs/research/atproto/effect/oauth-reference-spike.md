---
type: Experiment
title: Real OAuth login, refresh, and revocation with the reference PDS
description: Exercise the agreed Effect client and handler boundaries using the official OAuthServerAgent and OAuthVerifier.
tags: [atproto, effect, oauth, dpop, interoperability]
sources:
  - id: lifecycle
    resource: ../../../../test/reference-pds/oauth.test.ts
    title: Stock handle login, interrupted reads and sign-out races
  - id: lifecycle-matrix
    resource: https://github.com/lloydrichards/effect-atproto/blob/af828dd1ec8a7ce12e5f68ed299a0f4f4d6e0811/test/reference-pds/oauth.test.ts
    title: Original fault injection and process restart runs
  - id: lifecycle-store
    resource: ../../../../test/reference-pds/oauth.ts
    title: Loopback Node OAuth client and SQLite claims
  - id: restart
    resource: ../../../../test/reference-pds/oauth-restart.test.ts
    title: Independent Node process verifying restore and closure
  - id: current-lock
    resource: ../../../../test/reference-pds/package-lock.json
    title: Installed issuer and client versions
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/probe.ts
    title: Browser login, protected query, refresh, cancellation, and revocation assertions
  - id: adapter
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/adapter.ts
    title: Effect login, session-bound client, and issuer adapter
  - id: fixture
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/reference-pds.ts
    title: Reference PDS and Effect CurrentAccount verification route
  - id: store
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/store.ts
    title: SQLite login claims, credential rotation, and signed-out marker
  - id: run
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/README.md
    title: Reproduction instructions
  - id: lock
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/package-lock.json
    title: Exact published package versions
  - id: profile
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth profile and loopback client metadata
---

# Real OAuth login, refresh, and revocation with the reference PDS

## Stock client 0.12.0

The reference suite runs `NodeOAuthClient` 0.7.0 with `@atproto/oauth-client` 0.12.0 and PDS 0.7.3. A Chromium login starts with a handle. The stock issuer and PDS share one loopback origin. The resolver and official server agent both use a transport that allows only the PDS and PLC fixture origins, prohibits redirects and requires a nonce on proof-bearing responses. The [packed consumer](oauth-client-api-design.md#authenticate-at-the-pds) exercises distinct origins with controlled responses.[^current-lock][^lifecycle-store][^lifecycle]

The Node consumer provides the [Sessions service](oauth-client-api-design.md#effect-service-for-issue-28). Each grant has a separate client. Two pending logins for one DID complete out of order and signing out of one leaves the other usable. Its SQLite store records a claim before sending the refresh request and conditionally commits the replacement against that version. The maintained suite exercises shared refresh, late sign-out, lost refresh responses and subject substitution. A fresh process checks persisted grants and local closure.[^restart]

### Original fault injection results

The initial experiment dropped local acknowledgement of grant writes and closure. Read-back establishes the outcome. Wrong callback bindings, a mismatched issuer, duplicate state and replay cannot trigger another code exchange. Changing the stored subject, issuer, audience or scope prevents restore before network I/O.[^lifecycle-matrix]

| Issuer event                                                    | Local outcome                                                                                                                       |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Refresh succeeds while the first reader is interrupted          | Two waiting readers succeed on one rotation. A separate Node process uses the saved key and grant for a protected read.             |
| Sign-out closes the session before the refresh response arrives | A replacement delivered within the cleanup deadline supplies the refresh token for revocation. No protected read leaves the client. |
| Replacement misses the cleanup deadline                         | Local closure survives. Remote cleanup remains unconfirmed.                                                                         |
| Refresh succeeds but the response is lost                       | The outstanding claim prevents a new process from reusing the old pair.                                                             |
| A controlled refresh reply substitutes a different valid DID    | The client discards the grant and requires a new login after restart. No authenticated read is dispatched.                          |
| Revocation succeeds but the response is lost                    | The client reports unconfirmed cleanup and retains local closure.                                                                   |

The original runs covered one live owner, simulated acknowledgement loss and sequential process restarts. The original adapter kept pending callbacks in memory. Abrupt process death, competing live workers and a browser cookie binding are still open.[^lifecycle-matrix][^restart]

## Archived control

The official `OAuthServerAgent` handled the issuer exchanges behind the [agreed Effect client API](oauth-client-api-design.md). The official `OAuthVerifier` protected an Effect handler that yielded `CurrentAccount`. Each of three cases starts with a real browser sign-in and consent. The cases vary when sign-out happens relative to token rotation. Effect owned the application session, including when to save it, which callers shared a refresh, and when to close it.[^probe][^adapter][^fixture]

## What ran

The standalone experiment pins the published PDS at 0.7.2, `@atproto/oauth-client` at 0.11.1, and `@atproto/oauth-provider` at 0.30.1. It uses Effect 4.2.0, Node 26, and Chromium. The PDS serves both roles on loopback. It issues the tokens and serves the protected resource. A small PLC fixture publishes and resolves the disposable account's DID document. The published PDS handles password sign-in, consent, token issuance, refresh, and revocation.[^lock][^profile][^fixture]

The archived browser harness documents the original setup and commands.[^run]

| Check                       | Observed result                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser login               | The browser signed in with the disposable account and granted the public loopback client the `atproto` scope. The callback rejected a mismatched binding. The valid callback persisted the session before returning its ID, and a duplicate callback caused zero extra exchanges.                                                              |
| Restore and protected reads | After reopening SQLite with a fresh client, the stock PDS's `com.atproto.server.getSession` and the Effect handler both identified the expected DID.                                                                                                                                                                                           |
| DPoP nonce challenges       | The issuer returned HTTP 400 with `use_dpop_nonce` in its body. The resource server returned HTTP 401 with that error in `WWW-Authenticate`. Each prompted a fresh proof. All proof-bearing responses in the three cases carried `DPoP-Nonce`.                                                                                                 |
| Refresh and cancellation    | The client saw its stored access token as expired. One real refresh rotated both tokens. The initiating call was interrupted after the issuer accepted the refresh. Two reads using the same bound client received the committed replacement and succeeded.                                                                                    |
| Revocation and closure      | SQLite recorded the closure and removed the credentials before issuer cleanup. One revocation request received a success response. A fresh proof using the just-revoked access token received HTTP 401 `invalid_token` from the Effect verifier route. Reopening SQLite preserved closure and a repeated sign-out issued no second revocation. |

The expiry test advances the client's clock check only. The issuer runs on its real clock. The experiment pauses the successful refresh response between the issuer and the adapter to control which operation sees it first.[^probe][^store]

## Sign-out during refresh

In both race cases, SQLite held a refresh claim when sign-out began. The issuer had already rotated the tokens, and the experiment held the successful response before the client could read it. Sign-out cleared the credentials and claim before waiting for the in-memory refresh. The closed row kept its original generation. A new query and the query already waiting for refresh both failed before sending a protected request.[^probe][^adapter][^store]

| When the client received the rotated tokens | Sign-out result                                                                                           | Verified at the PDS                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Within the cleanup budget                   | One revocation submitted the new refresh token. The replacement was available only to the sign-out call.  | A new proof with the paired access token received HTTP 401 `invalid_token`. |
| After the cleanup budget                    | Cleanup returned `unconfirmed`. The late replacement never committed, and no revocation request was sent. | The new access token still received HTTP 200 with the expected DID.         |

The same SQLite closure survived reopening in both cases. The new client could neither restore the session nor start another revocation. The timeout case shows why the app can report local sign-out while leaving issuer cleanup unconfirmed.[^probe][^store]

## Where the adapters fit

- **Issuer client.** Use the reference resolver and `OAuthServerAgent` for issuer discovery, pushed authorization requests, exchanging the callback code, validating the token subject against its issuer, and rotating the credentials. Use the agent's lower-level `request("revocation", ...)` to observe issuer failure. The convenience `revoke` method absorbs it. In the experiment, successful revocation of the refresh grant was followed by rejection of its paired access token.[^adapter][^probe]
- **Effect session.** The app passes the login binding into `completeLogin` and gets a saved session ID back. Restoring the session reloads the original DPoP key. `XrpcSession.client` supplies the verified PDS and authentication to the query transport. A session scope owns the refresh fiber, and SQLite claims the old generation before exchange and commits the replacement only while that claim is active.[^adapter][^store]
- **Resource transport.** Observe nonce headers and challenges before decoding an XRPC result. The probe wraps the agent's protected signing fetch to try one fresh proof on a challenged GET. That hook is an integration seam to settle before adopting the resource adapter. The official agent's issuer retry and the resource GET retry use different challenge formats. The run covers bodyless reads.[^probe][^adapter][^profile]
- **Effect server.** Supply the request method, canonical URL, and headers to `OAuthVerifier.authenticateRequest` with the expected PDS audience and baseline scope. The adapter maps the verified subject into `CurrentAccount` and forwards the verifier's nonce and challenge headers. This works with the reference issuer's token state. An Effect PDS would still need its own authorization routes or an integrated issuer, token and replay state, and endpoint permission checks.[^fixture][^profile]

The archived cases used one public Node client, a DID-based login, one issuer on the PDS origin and one live session owner. The timeout case held the refresh response before cleanup could send revocation.[^probe][^adapter]

The [stock client probe](#stock-client-0120) now starts from a handle. The [packed consumers](oauth-client-api-design.md#authenticate-at-the-pds) separate issuer and PDS origins with controlled responses. A live split-origin issuer, server-side browser cookie binding, cancellation during a revocation request and [recovery across workers](../research-questions.md#can-multiple-workers-recover-the-same-session) remain open.

[^lifecycle-matrix]: Original results at revision `af828dd1`.

[^lifecycle]: Live Chromium and PDS assertions, including transport faults.

[^lifecycle-store]: Account checks, conditional writes and bounded cleanup.

[^restart]: Restart checks run against the same SQLite file.

[^current-lock]: Isolated reference suite dependency graph.

[^probe]: Assertions in the end-to-end browser and wire probe.

[^adapter]: Effect login and session facade with the official reference agent.

[^fixture]: Reference PDS setup and verifier-backed Effect route.

[^store]: Claim predicates, transaction boundaries, and durable session state.

[^run]: Node, Chromium, and loopback reproduction instructions.

[^lock]: Pinned dependency graph used by the experiment.

[^profile]: [AT Protocol OAuth profile](https://atproto.com/specs/oauth).
