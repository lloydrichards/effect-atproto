---
type: Analysis
title: Effect and Yielded OAuth reuse audit
description: Which OAuth client, issuer, and resource-server components can support the Effect AT Protocol stack.
tags: [effect, atproto, oauth, dpop, interoperability]
sources:
  - id: pin
    resource: ../../../../packages/core/package.json
    title: Workspace Effect 4.2.1 pin
  - id: release
    resource: https://raw.githubusercontent.com/Effect-TS/effect/effect@4.2.2/packages/effect/package.json
    title: Effect 4.2.2 package exports
  - id: jose
    resource: https://github.com/Effect-TS/effect/pull/9883
    title: Merged Effect JOSE primitives
  - id: proposal
    resource: https://github.com/Effect-TS/effect/pull/11247
    title: Open Effect OAuth and OIDC client proposal
  - id: proposal-source
    resource: https://github.com/Effect-TS/effect/blob/67212b5e812de80e2f92b2645baf1d30b21512bb/packages/effect/src/oauth/OAuth.ts
    title: Audited OAuth proposal revision including the required-PAR guard
  - id: lineage
    resource: https://github.com/Effect-TS/effect/pull/9884
    title: Superseded OAuth client and external provider adapter proposal
  - id: mcp-auth
    resource: https://github.com/Effect-TS/effect/pull/11174
    title: Separate Effect MCP resource authentication proposal
  - id: yielded
    resource: https://github.com/yielded-dev/auth/pull/323
    title: Yielded OAuth client service and scoped layer
  - id: yielded-client
    resource: https://github.com/yielded-dev/auth/blob/491b984c8e7b00fbfbf821a1306cc6ac8b4513e9/packages/oauth/src/Grant.ts
    title: Yielded OAuth beta.52 bearer token decoder
  - id: yielded-sessions
    resource: https://github.com/yielded-dev/auth/blob/491b984c8e7b00fbfbf821a1306cc6ac8b4513e9/packages/auth/src/sessions/contract.ts
    title: Yielded local session operations at beta.52
  - id: yielded-server
    resource: https://yielded.dev/auth/reference/oauth/#authorization-server
    title: Yielded generic OAuth and OpenID authorization server and middleware
  - id: yielded-routes
    resource: https://github.com/yielded-dev/auth/blob/491b984c8e7b00fbfbf821a1306cc6ac8b4513e9/packages/auth/src/oauth/server/server.ts
    title: Yielded issuer route table and bearer token issuance
  - id: atproto
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth profile
  - id: atproto-client
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/dist/oauth-client.js
    title: Reference client login, callback, session storage, and revocation
  - id: atproto-agent
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/dist/oauth-server-agent.js
    title: Reference issuer exchange, refresh, identity verification, and revocation
  - id: atproto-nonce
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/dist/fetch-dpop.js
    title: Reference client's nonce response handling and retry behavior
  - id: upgrade
    resource: https://unpkg.com/@atproto/oauth-client@0.12.0/CHANGELOG.md
    title: Node safeFetch requirement and redirect handling in 0.12.0
  - id: control
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/adapter.ts
    title: Archived 0.11.1 agent construction, binding checks and protected GET retry
  - id: atproto-provider
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/oauth/oauth-provider/package.json
    title: Published authorization provider and verifier entry points
  - id: atproto-verifier
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/oauth/oauth-provider/src/oauth-verifier.ts#L104-L208
    title: Reference resource-server verification and DPoP challenge behavior
  - id: pds-auth
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/pds/src/auth-verifier.ts#L626-L674
    title: Reference PDS calls the verifier and emits nonce headers
---

# Effect and Yielded OAuth reuse audit

**Recommendation for [#28](https://github.com/lloydrichards/effect-atproto/issues/28): keep the official resolver and `OAuthServerAgent` behind the [agreed API](oauth-client-api-design.md).** Give the Effect session store sole authority to claim refresh, commit rotated credentials, restore the original proof key and close a local authorization. Do not run a second auto-refreshing client against the same grant.[^control][^atproto-client]

On December 26, 2026, the workspace pinned Effect 4.2.1. The published 4.2.2 package exports HTTP API and JOSE primitives but no `effect/oauth`. The comparison below is a source review of published packages and the open Effect proposal, not a new login run. The [reference experiment](oauth-reference-spike.md) records runtime evidence for the archived adapter and the 0.12.0 upgrade.[^pin][^release][^jose][^proposal]

## Which packages are related?

Daniel van der Merwe's open Effect proposal #11247 supersedes #9884 in the earlier `@effect/auth` proposal series. The earlier provider modules were clients for external identity providers. The current PR proposes OAuth and OIDC relying-party clients. The JOSE work from the same author already merged. Yielded publishes its own `@yielded/oauth` and `@yielded/auth` packages and shares the author and API lineage. Its full `OAuthServer` is in `@yielded/auth`.[^jose][^lineage][^proposal][^yielded][^yielded-server]

## Client fit

AT Protocol requires a pushed authorization request (PAR) with DPoP, not just a browser redirect with PKCE. A valid exchange must also identify the intended account and its PDS. Neither generic client supplies that binding or restores a durable AT Protocol authorization.[^atproto][^proposal-source][^yielded-client]

- **Effect #11247 at `67212b5`.** `authorize` rejects required PAR. The token path caches a nonce by signer thumbprint and retries once on a fresh nonce challenge, but allows success without a nonce. `refresh` is an explicit exchange. `revoke` checks HTTP status but calls the endpoint without the proof signer. Revisit after release if PAR and proof handling cover the whole flow.[^proposal-source]
- **`@yielded/oauth` 0.1.0-beta.52.** The typed grant parser accepts only bearer tokens. A raw receipt avoids that parser, but still leaves PAR, DPoP signing and nonce challenges to the adapter. Generic refresh grants and revocation do not implement rotation claims or local sign-out.[^yielded-client][^yielded]
- **`@atproto/oauth-client` 0.12.0.** Require PAR through the agent. `exchangeCode` checks the issuer for the response’s `sub` and returns the PDS as audience. `refresh` checks the saved DID and copies it into the result. Comparing that result with the saved DID cannot validate the issuer’s response. For #28, inspect the refresh response’s `sub` before committing credentials and verify the issuer, PDS and scopes. After durable closure, use `request("revocation", …)` because `revoke` suppresses errors.[^atproto-client][^atproto-agent][^control]

## Local web sessions

`@yielded/auth` 0.1.0-beta.52 can verify, renew, list and revoke an application's own sessions. For an app already using it, map a verified local session to an opaque AT Protocol `SessionId` on the server. Renewing the web session must not rotate the delegated grant. Ending the web session removes local access; disconnecting the account separately calls the SDK's `signOut`. Do not prototype a second session layer for #28: it adds a mapping and two lifetimes without replacing the proof key, rotation claim or issuer cleanup.[^yielded-sessions][^control]

## Reference control and client upgrade

The [three archived cases](oauth-reference-spike.md#what-ran) used `@atproto/oauth-client` 0.11.1, PDS 0.7.2 and provider 0.30.1. They exercised DID login, SQLite restore, issuer 400 and resource 401 nonce challenges, shared rotation after interruption and sign-out during refresh. Late rotation could leave a usable remote token despite durable local closure. The issuer and PDS shared one origin, reads were bodyless and every proof response supplied a nonce.[^control]

The archived Node adapter passes a bare `wire` fetch as the agent's final argument. In 0.12.0 that argument is an options object and user-selected hosts require `safeFetch`. The [updated probe](oauth-reference-spike.md#stock-client-0120) supplies the same guarded transport to the resolver and agent and confines loopback access to the fixture. The wrapper now preserves redirect mode, so set and test a no-follow policy. It still returns responses without a nonce. Reject those at the transport boundary before accepting a result, including on retry. The control used an issuer-mode signing hook plus a separate resource GET retry; do not generalize it to uploads.[^upgrade][^atproto-nonce][^atproto-agent][^control][^atproto]

## Issuing credentials and protecting the PDS

Effect also had a separate MCP resource-auth proposal that delegated issuance to an external server. It closed unmerged. The released HttpApi middleware remains useful for injecting verified identity into handlers.[^mcp-auth][^release]

Yielded's issuer supplies generic OAuth authorization and token endpoints, PKCE, client registration including Client ID Metadata Documents, rotating refresh grants, and revocation. Its resource middleware supplies typed verified access. The audited routes lack PAR and the issuer produces bearer tokens. The bearer and JWT verifier checks do not establish AT Protocol DPoP binding. Use these as Effect service and persistence precedents.[^yielded-server][^yielded-routes]

The reference `@atproto/oauth-provider` exposes `/provider` for the authorization server and `/verifier` for the resource server. The [control](oauth-reference-spike.md) exercised a verifier-backed handler. For an Effect PDS, evaluate `OAuthVerifier.authenticateRequest` in the [`XrpcServer.AccountVerifier` service](xrpc-api-design.md#protected-unary-endpoints) for token validation, DPoP replay protection, and nonce challenges. Confirm that the chosen issuer and PDS supply the right keys, token lookup as required, and resource binding. Effect handlers still own repository permission checks, and the router sends the nonce and challenge headers. This makes issuer reuse and protected XRPC routing independently testable.[^atproto][^atproto-provider][^atproto-verifier][^pds-auth]

## What to verify before choosing the dependency

1. Exercise browser cookie binding and separate issuer and PDS origins in the stock login flow. The [packed consumer](oauth-client-api-design.md#authenticate-at-the-pds) already verifies routing across a nonce retry using controlled responses.
2. Run the [existing replay](xrpc-oauth-replay.md) and [rotation](xrpc-oauth-resilience.md) cases through the adapter. Include a missing nonce, one-shot upload, a failed attempt's body cleanup, a successful scoped download, and a crash after refresh claim and a lost commit acknowledgement. Verify the revocation result for an empty HTTP 200, an issuer failure, and a late refresh after durable local sign-out. Confirm that upstream retries honor the operation policy.
3. Check the reference verifier behind the Effect middleware with a valid request, a challenge before the write handler runs, and a request denied by repository policy. Decide whether the first Effect PDS uses a compatible issuer adapter or leaves issuer operation with the reference stack.

[^pin]: Workspace dependency at Effect 4.2.1.

[^release]: Published Effect 4.2.2 exports.

[^jose]: Merged `effect/jose` implementation and primitives.

[^proposal]: Open Effect client proposal and its declared scope.

[^proposal-source]: Operation signatures, PAR guard, token nonce handling, and revocation in the audited `OAuth.ts` revision.

[^lineage]: Earlier client and external provider adapters superseded by #11247.

[^mcp-auth]: Separate unmerged resource-server proposal for an external OAuth issuer.

[^yielded]: Yielded client service and layer work.

[^yielded-client]: Typed grant token schema and bearer decoding.

[^yielded-sessions]: Local verification, renewal, sign-out and revocation contracts.

[^yielded-server]: Yielded authorization server, token issuance, and resource middleware.

[^yielded-routes]: Yielded OAuth route table and bearer token response.

[^atproto]: AT Protocol identity checks, PAR, DPoP, and nonce requirements.

[^atproto-client]: Reference client login and DID-keyed session behavior.

[^atproto-agent]: Reference protocol operations, including issuer and subject validation.

[^atproto-nonce]: Reference response flow when the nonce header is absent and when a fresh nonce is supplied.

[^upgrade]: Published 0.12.0 migration notes.

[^control]: Archived adapter for the reference experiment, not a 0.12.0 run.

[^atproto-provider]: Provider and verifier module exports.

[^atproto-verifier]: Resource-server DPoP and token verification.

[^pds-auth]: The reference PDS applies the verifier and manages the HTTP response headers.
