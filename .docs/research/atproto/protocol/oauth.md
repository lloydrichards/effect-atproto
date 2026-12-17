---
type: Specification
title: AT Protocol OAuth
description: Bind an authorization session to an account DID, authoritative servers, permissions, and a DPoP key.
tags: [atproto, oauth, dpop, authorization]
sources:
  - id: oauth
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth specification
  - id: permissions
    resource: https://atproto.com/specs/permission
    title: AT Protocol Permissions specification
  - id: dpop
    resource: https://www.rfc-editor.org/rfc/rfc9449.html
    title: OAuth 2.0 Demonstrating Proof of Possession
---

# AT Protocol OAuth

AT Protocol uses the OAuth authorization code grant with PKCE (`S256`), Pushed Authorization Requests (PAR), and DPoP. A public HTTPS client metadata document normally acts as the `client_id`. Confidential clients publish public keys and authenticate with signed JWT client assertions (`private_key_jwt`). Public clients use DPoP as well. The client assertion key identifies the client across sessions and has a different role from the proof key bound to each session. [^oauth]

## Discovery and authorization

1. Resolve a supplied account DID or bidirectionally verified handle to the account's PDS, which is the OAuth Resource Server. Read its `/.well-known/oauth-protected-resource` metadata and discover its authorization server. That server may be the PDS or an entryway shared by multiple PDSes. Validate the `/.well-known/oauth-authorization-server` metadata and the issuer's origin. See [identity](identity.md). [^oauth]
2. Start a PAR with fresh state, a PKCE challenge, requested scopes, a registered redirect URI, and DPoP proof. Keep pending state in protected storage keyed by the random `state` parameter. Redirect to the authorization interface using the returned `request_uri`. On callback, verify `state` and `iss` against the pending flow before using the code and verifier at the token endpoint. [^oauth]
3. Check the token response `sub` DID against the expected account. When a flow started from a server hostname with no expected account, resolve the returned DID independently and confirm its PDS metadata links back to the bound issuer. This check applies even to applications that only sign users in. [^oauth]
4. Require `atproto` in the granted scopes returned with the token response. Granular permissions can cover repository collections and operations, proxied RPC methods and audiences, and other resources. The user may grant a subset of requested permissions. Keep transitional scopes explicit when considering compatibility with older clients. [^oauth] [^permissions]

## Requests and refresh

Clients send DPoP on token operations and on authorized [XRPC](xrpc.md) requests. Use a fresh proof for each request, tied to the request method and target URI, and to the access-token hash when calling a protected resource. Track server-issued nonces per session and server, since the authorization server and PDS can differ. A nonce challenge can require rebuilding the proof and retrying the request. The AT Protocol profile requires `ES256` support. [^oauth] [^dpop]

Treat access and refresh tokens as opaque. Refresh tokens are generally single-use, so coordinate refreshes per session and persist replacement credentials together. Multiple independent workers restoring the same session may need coordination through the backing store. Keep credentials, the DPoP private key, and state binding in the session boundary. The authorization server can limit session lifetime and revoke refresh tokens. [^oauth]

## SDK research questions

The [agreed Effect OAuth client API](../effect/oauth-client-api-design.md) applies this flow to XRPC calls, durable refresh recovery, and sign-out.

- The [fake-session comparison](../effect/xrpc-oauth-replay.md) exercises the HTTP handoff, concurrent refresh, and body replay with pre-resolved endpoints. Check what existing AT Protocol OAuth clients expose for dependency injection and where browser and server runtimes require different adapters.
- The [nonce and rotation comparison](../effect/xrpc-oauth-resilience.md) covers challenges from both servers, interruption, and a failed save. Test issuer or subject mismatch, stale identity after a host change, a reduced scope grant, and recovery after a process restarts with an uncertain refresh outcome.
- Discovery uses externally supplied URLs and metadata. Preserve the spec's defensive fetching boundary alongside server-specific HTTP configuration, and keep tokens and proof keys confined to the session. [^oauth]

[^oauth]: [AT Protocol OAuth specification](https://atproto.com/specs/oauth).

[^permissions]: [AT Protocol Permissions specification](https://atproto.com/specs/permission).

[^dpop]: [OAuth 2.0 Demonstrating Proof of Possession](https://www.rfc-editor.org/rfc/rfc9449.html).
