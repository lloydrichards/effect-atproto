---
type: Analysis
title: Effect and Yielded OAuth reuse audit
description: Which OAuth client, issuer, and resource-server components can support the Effect AT Protocol stack.
tags: [effect, atproto, oauth, dpop, interoperability]
sources:
  - id: pin
    resource: ../../../../packages/atproto/package.json
    title: Workspace Effect 4.2.0 pin
  - id: release
    resource: https://raw.githubusercontent.com/Effect-TS/effect/effect@4.2.1/packages/effect/package.json
    title: Effect 4.2.1 package exports
  - id: jose
    resource: https://github.com/Effect-TS/effect/pull/9883
    title: Merged Effect JOSE primitives
  - id: proposal
    resource: https://github.com/Effect-TS/effect/pull/11247
    title: Open Effect OAuth and OIDC client proposal
  - id: proposal-source
    resource: https://github.com/Effect-TS/effect/blob/c446b11ded151bd2f7ed1c4789fb70cf1d5df6cc/packages/effect/src/oauth/OAuth.ts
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
    resource: https://github.com/yielded-dev/auth/blob/3c994eb794c9733854f49633828b0770fb922bf3/packages/oauth/src/Grant.ts
    title: Yielded OAuth beta.50 bearer token decoder
  - id: yielded-server
    resource: https://yielded.dev/auth/reference/oauth/#authorization-server
    title: Yielded generic OAuth and OpenID authorization server and middleware
  - id: yielded-routes
    resource: https://github.com/yielded-dev/auth/blob/3c994eb794c9733854f49633828b0770fb922bf3/packages/auth/src/oauth/server/server.ts
    title: Yielded issuer route table and bearer token issuance
  - id: atproto
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth profile
  - id: atproto-client
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/oauth/oauth-client/src/oauth-client.ts#L208-L484
    title: Reference client login, callback, session storage, and revocation
  - id: atproto-agent
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/oauth/oauth-client/src/oauth-server-agent.ts#L88-L240
    title: Reference issuer exchange, refresh, identity verification, and revocation
  - id: atproto-nonce
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/oauth/oauth-client/src/fetch-dpop.ts#L70-L137
    title: Reference client's nonce response handling and retry behavior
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

As checked on December 17, 2026, the repository uses Effect 4.2.0. The latest Effect release verified for this audit was 4.2.1. `effect/crypto`, `effect/jose`, and `effect/http-api` resolve at the workspace pin. The `effect/oauth` client is an open proposal. The audit checked source, package exports, and the proposed API. The [reference OAuth experiment](oauth-reference-spike.md) later exercised the reference agent and verifier with a real issuer.[^pin][^release][^jose][^proposal]

## Which packages are related?

Daniel van der Merwe's open Effect proposal #11247 supersedes #9884 in the earlier `@effect/auth` proposal series. The earlier provider modules were clients for external identity providers. The current PR proposes OAuth and OIDC relying-party clients. The JOSE work from the same author already merged. Yielded publishes its own `@yielded/oauth` and `@yielded/auth` packages and shares the author and API lineage. Its full `OAuthServer` is in `@yielded/auth`.[^jose][^lineage][^proposal][^yielded][^yielded-server]

## Client fit

The [agreed app-facing API](oauth-client-api-design.md) fits Effect's proposed split. Effect binds a client to an issuer and client registration. Its `authorize` produces a URL and transaction, and `callback` checks the transaction and returns tokens. Our `beginLogin` can conceal the transaction in protected storage. `completeLogin` must claim it, validate AT Protocol identity and granted scopes, store the session, and return a `SessionId`. Our session layer still owns the durable refresh claim, operation replay, restore, and sign-out.[^proposal][^atproto]

| Candidate                            | Reusable pieces                                                                                                                                                  | Adoption boundary                                                                                                                                                                                                                                                                |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Effect 4.2.0                         | Effect HTTP, typed middleware, secure randomness, digests, JWT/JWS, JWK thumbprints, and JWKS.                                                                   | Use the released primitives for custom glue. They supply building blocks for protocol checks.                                                                                                                                                                                    |
| Proposed `effect/oauth` at `c446b11` | PKCE and callback verification, issuer-bound token exchange and refresh, client authentication, revocation, and a DPoP signer.                                   | The high-level start rejects issuers that require PAR. AT Protocol requires PAR with DPoP from the initial request. Lower-level operations are future candidates after release. Recheck strict missing-nonce handling and DPoP at revocation before adopting them.               |
| `@yielded/oauth` 0.1.0-beta.50       | Effect-native generic OAuth exchanges and a raw token-response seam.                                                                                             | Its typed grant decoder accepts bearer tokens. Integrating the raw seam would still require AT Protocol PAR, DPoP, nonce handling, and account verification.                                                                                                                     |
| Official `@atproto/oauth-client`     | AT Protocol discovery, PAR, account verification, DPoP, token exchange and refresh. `OAuthServerAgent` exposes protocol operations below the high-level session. | Try the lower-level seam first to leave durable claims and replay policy in our adapter. The high-level client owns refresh, stores by account DID, and attempts to revoke the existing session on login. Those choices need reconciliation with one local ID per authorization. |

The reference client is an interoperability candidate. Its DPoP wrapper currently returns a response with a missing nonce to its caller, while the AT Protocol profile requires rejecting it. Exercise and enforce the nonce rule at the transport seam. Use an issuer operation that exposes the result for revocation so the SDK can distinguish local sign-out from remote acknowledgement.[^pin][^jose][^proposal-source][^yielded-client][^atproto][^atproto-client][^atproto-agent][^atproto-nonce]

## Issuing credentials and protecting the PDS

Effect also had a separate MCP resource-auth proposal that delegated issuance to an external server. It closed unmerged. The released HttpApi middleware remains useful for injecting verified identity into handlers.[^mcp-auth][^release]

Yielded's issuer supplies generic OAuth authorization and token endpoints, PKCE, client registration including Client ID Metadata Documents, rotating refresh grants, and revocation. Its resource middleware supplies typed verified access. The audited routes lack PAR and the issuer produces bearer tokens. The bearer and JWT verifier checks do not establish AT Protocol DPoP binding. Use these as Effect service and persistence precedents.[^yielded-server][^yielded-routes]

The reference `@atproto/oauth-provider` exposes `/provider` for the authorization server and `/verifier` for the resource server. Test the reference issuer with a client adapter first. For an Effect PDS, evaluate `OAuthVerifier.authenticateRequest` in the [`XrpcServer.AccountVerifier` service](xrpc-api-design.md#protected-unary-endpoints) for token validation, DPoP replay protection, and nonce challenges. Confirm that the chosen issuer and PDS supply the right keys, token lookup as required, and resource binding. Effect handlers still own repository permission checks, and the router sends the nonce and challenge headers. This makes issuer reuse and protected XRPC routing independently testable.[^atproto][^atproto-provider][^atproto-verifier][^pds-auth]

## What to verify before choosing the dependency

1. Run one real handle-or-DID login through the lower-level reference client and a reference issuer. Verify PAR, account DID and PDS binding, approved scopes, and the saved session ID.
2. Run the [existing replay](xrpc-oauth-replay.md) and [rotation](xrpc-oauth-resilience.md) cases through the adapter. Include a missing nonce, one-shot upload, a failed attempt's body cleanup, a successful scoped download, and a crash after refresh claim. Verify the revocation result for an empty HTTP 200, an issuer failure, and a late refresh after durable local sign-out. Confirm that upstream retries honor the operation policy.
3. Check the reference verifier behind the Effect middleware with a valid request, a challenge before the write handler runs, and a request denied by repository policy. Decide whether the first Effect PDS uses a compatible issuer adapter or leaves issuer operation with the reference stack.

[^pin]: Workspace dependency and module resolution at Effect 4.2.0.

[^release]: Published Effect 4.2.1 exports.

[^jose]: Merged `effect/jose` implementation and primitives.

[^proposal]: Open Effect client proposal and its declared scope.

[^proposal-source]: Operation signatures, PAR guard, token nonce handling, and revocation in the audited `OAuth.ts` revision.

[^lineage]: Earlier client and external provider adapters superseded by #11247.

[^mcp-auth]: Separate unmerged resource-server proposal for an external OAuth issuer.

[^yielded]: Yielded client service and layer work.

[^yielded-client]: Typed grant token schema and bearer decoding.

[^yielded-server]: Yielded authorization server, token issuance, and resource middleware.

[^yielded-routes]: Yielded OAuth route table and bearer token response.

[^atproto]: AT Protocol identity checks, PAR, DPoP, and nonce requirements.

[^atproto-client]: Reference client login and DID-keyed session behavior.

[^atproto-agent]: Reference protocol operations, including issuer and subject validation.

[^atproto-nonce]: Reference response flow when the nonce header is absent and when a fresh nonce is supplied.

[^atproto-provider]: Provider and verifier module exports.

[^atproto-verifier]: Resource-server DPoP and token verification.

[^pds-auth]: The reference PDS applies the verifier and manages the HTTP response headers.
