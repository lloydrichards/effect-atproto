---
type: Implementation
title: Official legacy AT Protocol and Bluesky Agent
description: The legacy official API layers generated namespace clients and Bluesky convenience methods over a generic XRPC client and session manager.
tags: [typescript, xrpc, oauth]
sources:
  - id: api-guide
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/README.md
    title: Official legacy API documentation
  - id: api-manifest
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/package.json
    title: Legacy API dependencies and generation scripts
  - id: agent-source
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/src/agent.ts
    title: Legacy Agent implementation
  - id: xrpc-source
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/xrpc/src/xrpc-client.ts
    title: Legacy XRPC transport implementation
  - id: credential-tests
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/src/atp-agent.test.ts
    title: Legacy app-password session tests
  - id: oauth-node
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/oauth/oauth-client-node/README.md
    title: Official Node OAuth client and persistence hooks
  - id: oauth-browser
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/oauth/oauth-client-browser/README.md
    title: Official browser OAuth client
---

# Official legacy AT Protocol and Bluesky Agent

`@atproto/api` bundles generated `com`, `app`, `chat`, and `tools` namespace methods. Its `Agent` extends `@atproto/xrpc`'s `XrpcClient` and adds Bluesky convenience operations, service proxy configuration, and labeler preferences. The package installs Lexicon JSON and runs the older `lex gen-api` command to build a typed client around its chosen definitions. The base transport looks up an operation by NSID in a runtime `@atproto/lexicon` registry, builds the HTTP request, and validates successful output. It leaves the commented-out request validation inactive. The package README directs new projects to the [modern Lexicon SDK](official-lex-sdk.md).[^api-guide][^api-manifest][^agent-source][^xrpc-source]

`Agent` accepts a session manager exposing the account DID and an HTTP handler. The documented credential path creates a `CredentialSession` and passes it to `Agent`, while the OAuth path passes a restored or freshly authorized `OAuthSession`. Both official OAuth clients also work with the modern client. The Node variant accepts application-supplied authorization-state and session stores and a session lock for multi-instance deployments. The browser variant is designed for applications that manage sessions client-side.[^agent-source][^api-guide][^oauth-node][^oauth-browser]

The legacy tests capture useful session invariants for [the Effect comparison](sdk-comparison.md). Concurrent requests share a credential refresh, refresh and login failures have explicit persistence behavior, and an authenticated fetch only sends its token to the current PDS origin. These are behavioral fixtures for session boundaries even if the new SDK chooses different APIs.[^credential-tests]

[^api-guide]: [Official legacy API documentation](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/README.md)

[^api-manifest]: [Legacy API dependencies and generation scripts](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/package.json)

[^agent-source]: [Legacy Agent implementation](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/src/agent.ts)

[^xrpc-source]: [Legacy XRPC transport implementation](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/xrpc/src/xrpc-client.ts)

[^credential-tests]: [Legacy app-password session tests](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/api/src/atp-agent.test.ts)

[^oauth-node]: [Official Node OAuth client and persistence hooks](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/oauth/oauth-client-node/README.md)

[^oauth-browser]: [Official browser OAuth client](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/oauth/oauth-client-browser/README.md)
