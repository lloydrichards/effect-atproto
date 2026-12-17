---
type: Analysis
title: TypeScript AT Protocol SDK comparison
description: A comparison of three XRPC client surfaces and candidate experiments for an Effect-native SDK.
tags: [typescript, sdk-design, testing]
sources:
  - id: fixtures
    resource: https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b
    title: AT Protocol interoperability fixtures
  - id: oauth-refresh
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/oauth/oauth-client/src/session-getter.test.ts
    title: Official OAuth session refresh tests
---

# TypeScript AT Protocol SDK comparison

| Input to a call                                                                                  | Where the contract lives                                                                                   | HTTP failure surface                                                           |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Generated schema with `xrpc` or `Client.call` in the [official Lexicon SDK](official-lex-sdk.md) | Operation value carries types and runtime schema. Response checks are on by default.                       | Throwing calls and a safe result union.                                        |
| Generated namespace method on the [legacy official Agent](official-legacy-api.md)                | Bundled TypeScript client plus runtime Lexicon registry. The registry resolves operation metadata by NSID. | Throwing calls with XRPC error classes.                                        |
| NSID or schema with [atcute](atcute.md)                                                          | Type-only registry augments NSID calls. Schema-valued calls use the runtime validation path.               | HTTP result has an `ok` discriminator. Transport and schema errors may reject. |

## Candidate design boundaries

- **Operation descriptors.** One explicit value can bind an NSID to its operation kind, parameters, media types, and declared responses or errors. An Effect exploration can compare an adapter over upstream runtime schemas with a small generator that emits Effect schemas from pinned Lexicon JSON. [Effect GraphQL codegen](../effect/graphql-codegen.md) is a precedent for descriptor generation. Use the same representative inputs for both, including an external reference, a recursive schema, an open union, and a binary endpoint.
- **Wire data and record schemas.** Test decoding the common AT value model separately from validating a specific record or XRPC body. Use an open union carrying an unknown `$type` and an invalid AT value as distinct cases. This probes how Effect Schema policies for excess fields, discriminator dispatch, defaults, and format refinements interact with protocol compatibility.
- **Transport and sessions.** Both modern SDKs make service origin and authentication a handler concern. Compare a Fetch-compatible OAuth adapter with an Effect-owned HTTP client that delegates authorized requests at that boundary. For the adapter, verify abort propagation, destination binding, typed failure mapping, and response body ownership. A replayable input and a one-shot upload stream need separate tests if a session renews credentials mid-request. Concurrent refresh of one grant is a useful fixture.[^oauth-refresh]
- **Convenience APIs.** Generic XRPC, typed record CRUD, and Bluesky application helpers have different dependencies. Test whether an application-defined Lexicon can use the same call path as a built-in one before adding convenience namespaces or offering Bluesky-specific types.

## Fixtures and experiment scope

The implementation-neutral interop repository provides CC0 fixtures for syntax, Lexicon documents and record values, data model serialization, cryptography, firehose, and MST behavior. Use the spec to settle discrepancies and the two SDKs as independent observations. The [official XRPC tests](official-lex-sdk.md#source-paths-to-reuse-in-research) and [atcute client tests](atcute.md#source-paths-to-reuse-in-research) provide examples for fake transports and API behavior beyond the fixture corpus.[^fixtures]

A first experiment can use a fake server and two pinned operations, a JSON query and a binary operation. Compare request serialization, error preservation, unknown payload fields, and cleanup on interruption. A codegen experiment can use those same descriptors and check whether source order or working directory changes the generated output. These experiments can run independently of the production package or real accounts.

[^fixtures]: [AT Protocol interoperability fixtures](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b)

[^oauth-refresh]: [Official OAuth session refresh tests](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/packages/oauth/oauth-client/src/session-getter.test.ts)
