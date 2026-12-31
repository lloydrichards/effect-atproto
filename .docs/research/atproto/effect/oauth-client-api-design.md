---
type: Design
title: Agreed Effect OAuth client API
description: Sign in to an account, persist a session, bind an XRPC client, rotate credentials, and sign out durably.
tags: [atproto, effect, oauth, dpop, api]
sources:
  - id: session-client
    resource: ../../../../packages/core/src/XrpcClient.ts
    title: Session transport contract, PDS origin and supported bodies
  - id: browser-binding
    resource: ../../../../apps/client/src/BrowserLogin.ts
    title: Binding an existing OAuth session to an XRPC client
  - id: sessions
    resource: ../../../../packages/oauth/src/OAuth.ts
    title: Sessions, adapter contract and grant validation
  - id: statusphere
    resource: ../../../../packages/oauth/src/BrowserOAuth.ts
    title: Browser Layer and single selected grant
  - id: decision
    resource: https://github.com/lloydrichards/effect-atproto/issues/28#issuecomment-8105529629
    title: OAuth adapter ownership for issue 28
  - id: effect-client
    resource: https://github.com/Effect-TS/effect/blob/67212b5e812de80e2f92b2645baf1d30b21512bb/packages/effect/src/oauth/OAuth.ts
    title: Proposed Effect OAuth client, callback, PAR guard and token exchanges
  - id: lifecycle
    resource: ../../../../packages/oauth/src/NodeOAuth.ts
    title: Node Layer with separate grant owners and durable local closure
  - id: challenge
    resource: ../../../../packages/oauth/src/internal/sdk.ts
    title: Recognizing an invalid-token response after a forced refresh
  - id: official-session
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/dist/oauth-session.js
    title: Pinned OAuthSession handling of absolute URLs and failed refreshes
  - id: agent
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/dist/oauth-server-agent.js
    title: Refresh subject handling in the official agent
  - id: post
    resource: ../../../../packages/bsky/src/Post.ts
    title: Publishing with a DID and a typed session client
  - id: oauth
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth identity, authorization flow, token lifetime, and DPoP profile
  - id: xrpc
    resource: https://atproto.com/specs/xrpc#service-proxying
    title: PDS service proxying
  - id: labelers
    resource: https://atproto.com/specs/label
    title: Labeler selection and redaction
  - id: routing-test
    resource: ../../../../packages/effect-atproto/test/oauth/consumer.mjs
    title: Packed Node and browser OAuth consumers
  - id: uploads
    resource: ../../../../packages/core/test/XrpcStreaming.test.ts
    title: Buffered uploads and refusal to replay streams
  - id: xrpc-test
    resource: ../../../../packages/core/test/XrpcClient.test.ts
    title: Session response validation
  - id: oauth-sdk
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/oauth/oauth-client/src/oauth-client.ts#L208-L484
    title: Official TypeScript OAuth login, callback, restore, and revocation
  - id: oauth-store
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/oauth/oauth-client-node/README.md#requestlock
    title: Official TypeScript session store and request locking
  - id: code
    resource: https://www.rfc-editor.org/rfc/rfc6749.html#section-4.1.2
    title: OAuth authorization code usage
  - id: dpop
    resource: https://www.rfc-editor.org/rfc/rfc9449.html#section-8
    title: DPoP issuer and resource-server nonce challenges
  - id: websocket
    resource: https://websockets.spec.whatwg.org/#opening-handshake
    title: Browser WebSocket handshake and script API
  - id: effect-upgrade
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/platform/bun/src/BunHttpServer.ts#L698-L709
    title: Effect 4.2.0 Bun adapter rejects custom WebSocket upgrade headers
  - id: retries
    resource: https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2
    title: HTTP retry safety and idempotency
  - id: revocation
    resource: https://www.rfc-editor.org/rfc/rfc7009.html#section-2
    title: OAuth token revocation and acknowledgement
  - id: metadata
    resource: https://www.rfc-editor.org/rfc/rfc8414.html#section-2
    title: OAuth issuer metadata and optional revocation endpoint
  - id: sql
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/sql/SqlClient.ts#L89-L112
    title: Effect SQL transaction retries and ambiguous commit acknowledgement
---

# Agreed Effect OAuth client API

This design composes with the [XRPC API](xrpc-api-design.md). The [routing and replay](xrpc-oauth-replay.md) and [rotation resilience](xrpc-oauth-resilience.md) experiments use fake sessions and model one runtime. They establish the observed failure cases. The [stock issuer probe](oauth-reference-spike.md#stock-client-0120) checks recovery in a separate Node process. Abrupt process death and concurrent owners still need coverage.

The [OAuth reuse audit](oauth-reuse-audit.md) compares the Effect client proposal, Yielded Auth, and reference AT Protocol packages as implementation options. The [reference OAuth experiment](oauth-reference-spike.md) tests this API shape through a real login, shared refresh, and revocation.

## Effect service for issue 28

Import `Sessions` from `effect-atproto/oauth`. Provide one Layer per registration from `effect-atproto/oauth/browser` or `effect-atproto/oauth/node`. Both SDK peers are optional. Use `Sessions.layer(acquireAdapter)` for a custom provider. The Layer owns the resources acquired by the platform adapter. Closing the Layer stops the owner. Calling `signOut` closes one authorization. The [adapter decision](https://github.com/lloydrichards/effect-atproto/issues/28#issuecomment-8105529629) gives one store authority over refresh and sign-out.[^sessions][^decision]

The Node Layer delegates durable attempts and grants to an application-provided `Store`. It separates attempts by state and live owners by authorization ID. The store atomically claims callbacks and compares the phase and version before replacing a grant. Two grants for the same DID can have different permissions and proof keys.[^lifecycle]

The browser SDK replaces credentials in IndexedDB by DID. Statusphere keeps a selected session ID in local storage and a login binding in session storage. A second login for the same DID can replace the credentials before the browser saves the new selection. The adapter records the DPoP public key thumbprint with the selection and checks it before restore, send and revocation. An old selection cannot claim the replacement grant. Local sign-out clears the selection first and reports issuer cleanup as unconfirmed.[^statusphere]

The app checks ownership of the selected ID in its own authenticated context. The `SessionId` brand prevents passing a DID by mistake. Decoding a string cannot establish ownership. Use an app-defined lookup key for the continuation and resolve it to a local destination after login. Keep bindings, callback parameters, session IDs and tokens out of logs and spans.

`restore` returns a bound account. Keep the Layer open through the last use of its client. The caller can yield the service in `Effect.gen` or pipe the result of `Sessions.use`. The endpoint keeps its own errors and schema requirements.[^session-client][^post]

```ts
import { Effect } from "effect";
import { Sessions, type SessionId } from "effect-atproto/oauth";
import { Post } from "effect-atproto/bsky";

const publish = (id: SessionId, text: string) =>
  Sessions.use((sessions) => sessions.restore(id)).pipe(
    Effect.flatMap((account) => Post.createWithSession(account, { text })),
  );
```

### Recovery after restore

Use `Option<SessionId>` for an empty account selection. A store failure, a live refresh and a required new login need different recovery actions. The composer loses this distinction when `select` applies `Effect.option` to discovery and restore.[^browser-binding]

A managed `OAuth.Account<E>` carries the adapter's send failure. When the grant expires between restore and dispatch, use `Effect.catchReason("XrpcSessionTransportError", "Send", ...)` to inspect `reason.cause`. A `reauthorize` result can prompt a new login. An ambiguous write still needs reconciliation. For an existing official session, `OAuth.fromSession` retains the opaque `OAuthSendError`.[^sessions][^session-client][^retries]

The pinned client can return the original `401 invalid_token` when forced refresh fails. Both adapters recognize that challenge and recover the typed failure from the current grant state. A generic 401 still follows the XRPC response path.[^official-session][^challenge][^lifecycle][^statusphere]

### Where a future Auth package fits

The proposed Effect `OAuth.Client` handles one issuer and client registration. After discovery, construct it for that verified pair inside the adapter. Pass the grant's signer at the exchange boundary. Keep transactions, keys, raw token results and provider errors private. The application can use a separate web Auth service to associate its signed-in user with authorized session IDs. It decides whether logging out of the website also disconnects an AT Protocol grant.[^effect-client][^decision]

| Session operation                 | Possible delegation to Effect OAuth             | AT Protocol adapter responsibility                                                         |
| --------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `beginLogin`                      | PKCE and authorization transaction              | Discover the account, PDS and issuer, perform PAR with DPoP and persist the bound attempt. |
| `completeLogin`                   | Verify the callback and exchange the code       | Claim once, verify the DID, PDS and granted scopes, then commit the session.               |
| `restore` and authenticated calls | Explicit refresh exchange                       | Load the original key, coordinate refresh, validate rotation and sign each PDS attempt.    |
| `signOut`                         | Revocation exchange when proof handling permits | Close locally first and report the issuer outcome separately.                              |

Effect proposal #11247 at `67212b5` rejects mandatory PAR. Keep the official resolver and agent behind this boundary for now. A replacement must pass the same lifecycle and routing tests. Each grant has one refresh owner throughout. See the [reuse audit](oauth-reuse-audit.md) for the proof and nonce requirements.[^effect-client][^decision][^oauth]

## Begin login, complete the callback, and restore

The first login input is a handle or DID. `beginLogin` resolves the verified account and PDS, discovers the issuer, and prepares the authorization request using PAR, PKCE, and a new DPoP key for the session. Before returning the authorization URL, save a short-lived pending attempt bound to the initiating browser or app context. Store the expected DID and issuer, registered callback URI, PKCE verifier, original DPoP key or key reference, expiry, and app continuation. OAuth `state` is the opaque lookup value. The app owns navigation and callback routing.[^oauth][^oauth-sdk]

Validate security-critical callback parameters without collapsing duplicates, check the attempt's expiry and initiating context, and compare `iss` with the saved issuer. Atomically claim the pending attempt before exchanging the code using the saved issuer, redirect URI, PKCE verifier, and DPoP key. Verify that the response's `sub` matches the expected DID and that the granted scopes include `atproto`. Store the actual granted scopes.[^oauth][^code]

Reserve a fresh `SessionId` for the attempt. Claim the callback once before exchanging the code. In Node, `Store.claimAttempt` consumes the state, `Store.create` records an exchange in progress and a conditional write saves the ready grant. These are separate operations. The browser SDK and application selection also commit separately. Return the receipt only after the grant and its selection are usable. If the outcome is uncertain, confirm the exact grant by authoritative read-back or start a new login. Never repeat the code exchange to discover the outcome. An explicit issuer nonce rejection can get a bounded new proof attempt.[^lifecycle][^statusphere][^code][^dpop][^sql]

## Authenticate at the PDS

`XrpcClient.fromSession` returns a `SessionClient<E>` for queries and procedures with JSON, empty bodies or buffered `Uint8Array` uploads. It fixes the destination to the verified PDS and preserves the adapter’s send error type. For an existing OAuth session, `OAuth.fromSession` returns an `OAuth.Account` with a DID, origin, scope and bound client. Its send failures use `OAuthSendError`. The application transport owns credentials, refresh and replay. An anonymous AppView call uses `XrpcClient.query` with an explicit `origin`.[^session-client][^browser-binding]

```ts
const calls = Effect.gen(function* () {
  const account = yield* OAuth.fromSession(session);
  yield* account.client.procedure(createRecord, { input });
  yield* XrpcClient.query(getProfile, {
    origin: publicAppView,
    params: { actor },
  });
});
```

Session queries and procedures accept `routing` for one call. `XrpcClient.SessionRouting` validates a proxy DID and service fragment and an optional list of labeler DIDs with redaction preferences. The SDK sends `atproto-proxy` and `atproto-accept-labelers` to the same PDS. Repeated labelers share one entry and a request for redaction wins.[^session-client][^xrpc][^labelers]

The packed Node consumer restores a fixture grant through the Node adapter. A controlled nonce challenge verifies that the client signs each attempt with a fresh proof and sends the same JSON and routing headers to the PDS. The packed browser consumer uses controlled discovery and issuer responses in Chromium. It completes login, restores the selected account after a reload and verifies that sign-out survives another reload.[^routing-test]

The core XRPC tests cover redirect responses and missing resource-server nonces.[^xrpc-test] The [stock issuer probe](oauth-reference-spike.md#stock-client-0120) checks the Node adapter against a real PDS with Chromium consent and concurrent refreshes.

If refresh discovers a new PDS, the pinned client can send an absolute URL at the old origin without credentials. That would still disclose a procedure body. The browser adapter passes the XRPC path and query to the SDK and checks the signed destination against the selected audience before dispatch. A mismatch clears that selection and requires a new login. The Node adapter checks the audience before saving replacement credentials.[^official-session][^statusphere][^lifecycle]

Check the final destination before attaching credentials and sign each send with a fresh DPoP proof. Observe status, challenges, and nonce headers before endpoint error decoding, including nonce updates on success. Reject responses missing `DPoP-Nonce` when the request carried a DPoP proof. A recognized nonce challenge changes the proof. A recognized invalid-token challenge can trigger refresh. A generic 401 or insufficient permission alone leaves the request failed.[^oauth][^dpop]

Replaying a send requires both a rebuildable request and evidence that repeating the operation is safe. The bound client can resend JSON and buffered bytes. It rejects a one-shot stream before dispatch. A streaming client would need to open a fresh source for each eligible retry and close the rejected attempt first. Keep successful downloads in the caller's scope.[^session-client][^uploads]

A trusted rejection can establish that a write never ran. The replay fixture simulates this with a synthetic signal. Production policy needs evidence from the authenticated challenge and server behavior. A lost write response leaves the outcome ambiguous. Reconcile the record before retrying.[^retries]

### Deferred authenticated subscriptions

Keep the first two-PDS demo on protected unary writes and public repo streams. The [account policy](xrpc-api-design.md#protected-unary-endpoints) accepts only queries and procedures. A private feed would need a separate check on the opening HTTP GET before accepting the WebSocket and would need `XrpcServer.CurrentAccount` throughout the stream. Put the DPoP nonce on the `401` challenge or the successful `101`. Any permission check that needs to return HTTP `403` belongs before the upgrade. The pinned Effect Bun adapter cannot attach custom WebSocket `101` headers, so the private feed needs an adapter for both sending and observing handshake metadata.[^oauth][^dpop][^effect-upgrade]

The bound session would sign the verified HTTP(S) origin and XRPC path, excluding the cursor query. Allow one retry of a confirmed pre-upgrade nonce challenge with a fresh proof and the same cursor. Once a socket opens, the caller owns reconnection and cursor selection. Close the local streams when their session signs out and make server-side authorization expire with the verified access token. That expiry needs to come from the verifier.[^oauth][^dpop]

Browser WebSocket code cannot supply the DPoP headers or read handshake status and nonce headers. The demo browser reads the AppView through HTTP. If browser push is needed, use an app-owned same-origin gateway that checks the browser session and `Origin`, with the upstream DPoP connection owned by the server.[^websocket]

## Session storage and refresh recovery

Store a versioned record per authorization. Persist the account DID, client and issuer binding, verified PDS, granted scopes, access token and access to the original DPoP key. The Node adapter stores a refresh token and expiry only when supplied by the issuer. The app uses an opaque session ID. The nonce cache can start empty after restore and learn a nonce through the challenge flow.[^oauth][^lifecycle]

The live session owns refresh. Concurrent callers share one refresh. Canceling a waiting call leaves the refresh available to other callers. In Node, `Store.read` loads the grant and `Store.compareAndSet` checks its phase and version on each transition. A refresh claims `ready` as `rotating` before exchange and commits the replacement as `ready` at the next version. Workers sharing a store must also share the request lock.[^lifecycle][^oauth-store]

Keep issuer I/O outside the local transaction. Commit the replacement credentials together with the new version. Publish credentials only after acknowledgement or authoritative confirmation of that commit. A live owner that still has the validated replacement may safely retry the conditional local commit.[^oauth][^oauth-store][^sql]

Validate the issuer's refresh response before the agent normalizes it. In `@atproto/oauth-client` 0.12.0, `OAuthServerAgent.refresh` copies the saved subject into its result. Both platform adapters apply `matchesGrant(expectedDid)` to the raw successful token response before returning it to the SDK. A different subject requires a fresh login. The [stock issuer probe](oauth-reference-spike.md#stock-client-0120) substitutes a different valid DID and checks that no replacement is committed or sent.[^agent][^lifecycle][^statusphere]

| What the store can establish                          | Restore behavior                                                                                                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The grant committed and the matching key is available | Restore the session, including when the previous runtime lost the commit acknowledgement.                                                                                                                                       |
| A refresh claim belongs to a live owner               | Wait for the owner or surface refresh in progress.                                                                                                                                                                              |
| A refresh claim survived without a known outcome      | Require authorization again. The issuer may already have consumed the old grant, including when the client lost the response. A process can also die before dispatch, so this rule can require a fresh login after that window. |
| The store cannot be read                              | Return a typed store failure.                                                                                                                                                                                                   |

## Sign out and revoke

`signOut(sessionId)` durably closes one local authorization before contacting the issuer. Block new authenticated dispatch and replay, and make an old refresh claim ineligible to restore the session. A store failure stays a local sign-out error until an authoritative read confirms closure. Once closed, the app can treat the user as signed out even if issuer cleanup is unconfirmed.

If refresh committed first, use the latest committed credentials for cleanup. If a dispatched refresh is still running, give it a bounded chance to return. A late replacement can feed revocation only. Prefer the latest known refresh token at the verified issuer's advertised revocation endpoint, with the access token as fallback when the session has no refresh token. An acknowledgement concerns the submitted token. A response for an old token leaves the status of an unknown replacement unconfirmed.[^revocation][^metadata]

Return the remote result as data, with outcomes for acknowledged, unsupported, or unconfirmed revocation. Retain a non-secret signed-out marker. Keep any credentials needed for the bounded attempt in memory and release them after cleanup. Restart preserves the local closure and leaves unfinished remote cleanup unconfirmed. Issuer cleanup has no retry after restart.[^oauth-sdk][^revocation]

The [reference issuer experiment](oauth-reference-spike.md#sign-out-during-refresh) exercised a replacement arriving before and after the cleanup deadline. [Overlapping workers and abrupt process death](../research-questions.md#can-multiple-workers-recover-the-same-session) remain open.

[^session-client]: The SDK binds the destination and restricts supported body types.

[^browser-binding]: The composer restores an account during selection and binds the official session for XRPC.

[^decision]: Issue 28 assigns refresh and sign-out to one owner and keeps core free of Auth dependencies.

[^effect-client]: The proposal defines the issuer client and rejects authorization when the server requires PAR.

[^sessions]: The public service validates callback parameters and binds the adapter’s PDS transport.

[^statusphere]: The browser Layer owns the selected grant and verifies token responses at the fetch boundary.

[^lifecycle]: The Node Layer stores per-authorization claims and checks raw responses before token normalization.

[^challenge]: The shared adapter checks the status and the Bearer or DPoP challenge.

[^official-session]: The `fetchHandler` branches in `@atproto/oauth-client` 0.12.0 for changed audiences and failed forced refreshes.

[^xrpc-test]: Session tests cover redirects and missing nonces.

[^uploads]: The upload tests exercise buffered replay and rejection of one-shot streams before dispatch.

[^agent]: The refresh exchange reads the saved subject when constructing the returned token set.

[^post]: The session post helper accepts a DID and a session client parameterized by its send error.

[^oauth]: AT Protocol OAuth identity, authorization flow, token rotation, and DPoP requirements.

[^xrpc]: XRPC service proxying through the account's PDS.

[^labelers]: The labeler request header and duplicate selection rules.

[^routing-test]: The independent consumer exercises the official client with controlled issuer and PDS replies.

[^oauth-sdk]: Official TypeScript authorization, callback, restore, and local cleanup precedents.

[^oauth-store]: The official Node SDK composes a session store with a runtime request lock.

[^code]: OAuth authorization codes are single-use.

[^dpop]: Issuer and resource-server DPoP challenges can request a new nonce.

[^websocket]: Browser WebSocket handshake parameters, credentials mode, and opening behavior.

[^effect-upgrade]: The pinned Bun adapter accepts a WebSocket upgrade without custom response headers.

[^retries]: HTTP defines when a client can automatically retry a request.

[^revocation]: RFC 7009 defines endpoint behavior and what an acknowledgement means.

[^metadata]: OAuth issuer discovery can advertise a revocation endpoint.

[^sql]: Effect SQL describes retry and lost commit acknowledgement behavior.
