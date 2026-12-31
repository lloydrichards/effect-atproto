---
type: Design
title: OAuth grant ownership and recovery
description: Why a session belongs to one grant and how the SDK handles uncertain exchanges, retries and sign-out.
tags: [atproto, effect, oauth, dpop, api]
sources:
  - id: decision
    resource: https://github.com/lloydrichards/effect-atproto/issues/28#issuecomment-8105529629
    title: OAuth adapter ownership for issue 28
  - id: sessions
    resource: ../../../../packages/oauth/src/OAuth.ts
    title: Sessions, adapter contract and grant validation
  - id: oauth
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth identity, authorization flow, token lifetime, and DPoP profile
  - id: lifecycle
    resource: ../../../../packages/oauth/src/NodeOAuth.ts
    title: Node Layer with separate grant owners and durable local closure
  - id: statusphere
    resource: ../../../../packages/oauth/src/BrowserOAuth.ts
    title: Browser Layer and single selected grant
  - id: uploads
    resource: ../../../../packages/core/test/XrpcStreaming.test.ts
    title: Buffered uploads and refusal to replay streams
  - id: websocket
    resource: https://websockets.spec.whatwg.org/#the-websocket-interface
    title: Browser WebSocket handshake and script API
  - id: official-session
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/dist/oauth-session.js
    title: Resource dispatch before and after automatic refresh
  - id: challenge
    resource: ../../../../packages/oauth/src/internal/sdk.ts
    title: Failed refresh and invalid token challenges
  - id: agent
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/dist/oauth-server-agent.js
    title: Refresh subject handling in the official agent
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/probe.ts
    title: Browser login, protected query, refresh, cancellation, and revocation assertions
---

# OAuth grant ownership and recovery

## One owner per authorization

An account DID can have several grants with different scopes and proof keys. An application maps its signed-in user to opaque `SessionId` values and checks ownership before restore or sign-out. A web session renewal must never rotate the delegated grant. Disconnecting a grant and logging out of the website are separate application decisions.[^decision]

`Sessions` owns the adapter for one client registration. Keep its Layer alive through the last bound request. Closing that scope releases resources. Signing out closes one grant. Never run two independent refresh owners against one grant.[^sessions]

A future Effect Auth client could handle exchanges behind this boundary. Require support for pushed authorization requests (PAR), proof of possession (DPoP), nonce challenges and access to the original token response. The adapter still owns AT Protocol discovery, account and audience checks, and durable rotation. A generic OAuth success does not prove which DID authorized the application.[^oauth]

## Bind the callback to the attempt

Resolve the [account and PDS](../protocol/identity.md) before selecting the issuer. Protect server-side discovery against untrusted destinations and redirects. Bind short-lived state to the initiating context, expected DID, issuer, redirect URI, PKCE verifier and fresh proof key. Preserve duplicate callback parameters for validation. Check the binding, expiry and issuer before consuming the attempt.[^oauth]

In Node, claiming the attempt, creating an exchange row and committing a ready grant are separate operations. In the browser, the SDK can persist credentials before the application saves its selection. If the outcome is uncertain, confirm the exact grant by reading it back or start a new login. Repeating a code exchange cannot recover a lost acknowledgement.[^lifecycle][^statusphere]

Verify the returned subject and require `atproto` in the actual grant. Keep the granted scopes even when they differ from the requested set. The browser SDK keys credentials by DID. A second login can replace them while an old selection still exists. Check the selected proof key thumbprint before restore, dispatch and revocation so the old selection cannot use or revoke the replacement.[^statusphere]

## Authenticate at the PDS

A bound [XRPC client](xrpc-api-design.md) sends requests to the verified PDS. Proxy selection changes the service named in `atproto-proxy`, never the HTTP origin. Keep the authorization server and PDS nonce state separate. Generate a fresh proof for each attempt and inspect nonce headers before decoding endpoint errors.[^oauth]

Bind only a transport that can reject a changed audience at final dispatch. The official client can refresh inside `fetchHandler`, after a metadata check. An absolute URL can then send the procedure body unsigned to the previous host. A relative path alone can retarget the write. This is why the SDK cannot safely bind a bare official session.[^official-session]

Use a relative resource path with an origin check on every signed attempt. The browser checks the signed destination and clears a mismatched selection. Node checks the audience before saving a replacement. The browser check simulates an origin change. Recovery during a live PDS migration remains unverified.[^statusphere][^lifecycle]

Retry only when the body can be rebuilt **and** the operation is safe to repeat. JSON and buffered bytes can be sent again. Reject one-shot uploads before dispatch. A verified nonce rejection can justify a fresh proof. A lost response or missing nonce leaves a write uncertain. Reconcile the record before retrying.[^uploads][^oauth]

A forced refresh can fail while the official client returns the original `401 invalid_token` response. On that challenge, consult the grant state to distinguish a required login from a storage failure. A generic 401 still follows the ordinary XRPC error path.[^challenge]

### Deferred authenticated subscriptions

A private subscription needs a verifier before upgrade, nonce access on both 401 and 101, and a way to end the stream at authorization expiry. Browser WebSockets lack access to the required handshake headers. Keep subscriptions public until a transport can enforce those conditions.[^websocket]

## Session storage and refresh recovery

Check the raw refresh response before handing it to the official client. In `@atproto/oauth-client` 0.12.0, `OAuthServerAgent.refresh` copies the saved subject into the result. Comparing that result with the saved DID would hide an issuer mismatch. Both adapters check the raw subject and require a new login on mismatch.[^agent][^statusphere][^lifecycle]

Node claims a ready version as rotating before issuer I/O. Commit replacement credentials together, conditional on the phase and version. A stale writer must never reopen a closed grant. A waiting caller can cancel without canceling another caller's refresh. Workers sharing grants need a shared request lock.[^lifecycle]

Restore a confirmed replacement with its original proof key. Distinguish a live owner from an unreadable store. If a claim survives without a known exchange outcome, require authorization again because the issuer may have consumed the refresh token. Sequential restart does not establish recovery after overlapping workers crash.

## Sign out and revoke

Close local access before contacting the issuer. Node retains a closed row. The browser clears the selection and reports `unconfirmed` because the underlying client suppresses revocation errors. `already-closed` describes local state. `unsupported` means revocation is unavailable. Only `acknowledged` confirms an issuer response for the submitted token.[^sessions][^lifecycle][^statusphere]

In an earlier issuer experiment, a rotated token that arrived after the cleanup deadline still authorized a request. When the client revoked the replacement within the deadline, the PDS rejected the same request with HTTP 401. Local closure cannot guarantee remote revocation of an unseen replacement.[^probe]

[^decision]: The adapter decision assigns refresh and closure to a single owner.

[^sessions]: The public service distinguishes account binding, grant ownership and sign-out outcomes.

[^oauth]: The AT Protocol OAuth profile binds discovery, authorization and proof of possession.

[^lifecycle]: The Node adapter coordinates callback claims, versioned writes and closure.

[^statusphere]: The browser adapter checks the selected grant across credential replacement.

[^uploads]: The session transport accepts buffered bytes and rejects one-shot streams.

[^websocket]: The browser interface exposes neither custom request headers nor the upgrade response.

[^official-session]: The pinned client resolves the URL against the token audience again after a forced refresh.

[^challenge]: The adapters recognize a specific authentication challenge before classifying a send failure.

[^agent]: The pinned refresh implementation substitutes the stored subject.

[^probe]: The archived issuer probe delayed the successful refresh response across sign-out.
