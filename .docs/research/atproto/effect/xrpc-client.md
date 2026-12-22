---
type: Implementation
title: Effect building blocks for an XRPC client
description: Compare direct HttpClient composition with HttpApi endpoint generation for Lexicon request and response semantics.
tags:
  - effect
  - xrpc
  - transport
sources:
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: AT Protocol XRPC specification
  - id: oauth
    resource: https://atproto.com/specs/oauth
    title: AT Protocol OAuth specification
  - id: http-client
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/http/HttpClient.ts
    title: Effect 4.2.0 HttpClient
  - id: http-response
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/http/HttpClientResponse.ts
    title: Effect 4.2.0 HTTP response model
  - id: http-api
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/http-api/HttpApiClient.ts
    title: Effect 4.2.0 HttpApiClient
  - id: schema-parse
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/SchemaAST.ts
    title: Effect 4.2.0 Schema parse options
  - id: http-tests
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/test/httpapi/HttpApiClient.test.ts
    title: Effect 4.2.0 HttpApiClient tests
  - id: query-labels
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/label/queryLabels.json
    title: queryLabels Lexicon
  - id: update-handle
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/identity/updateHandle.json
    title: updateHandle Lexicon
  - id: get-repo
    resource: https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/sync/getRepo.json
    title: getRepo Lexicon
  - id: probe
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/compare.ts
    title: Side-by-side XRPC fixture runner
  - id: clients
    resource: https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/xrpc/clients.ts
    title: Direct and generated prototype clients
---

# Effect building blocks for an XRPC client

XRPC sends a GET for a Lexicon query or a POST for a procedure to `/xrpc/{nsid}`. Request defaults, repeated query keys, MIME types, error envelopes, service routing, and auth are part of the protocol contract. A client should work with JSON successes and errors, binary endpoint bodies, and non-JSON failures from intermediaries.[^xrpc]

The direct prototype owns request serialization, status and media-type checks, and protocol error decoding over `HttpClient`. The generated prototype projects the same fixture schemas, endpoint IDs, and encodings into `HttpApiEndpoint` values and uses `HttpApiClient.makeWith` to derive the client methods. Both accept the same scripted transport.[^clients][^http-client][^http-response][^http-api]

## Side-by-side replay

The archived `compare.ts` harness ran on Bun 1.4.2 with Effect 4.2.0.[^probe]

The three input contracts are transport-focused projections of pinned Lexicons. The harness uses in-memory responses at a reserved test origin. The repository payload is a synthetic byte sequence. Error statuses are selected by the fixture because the Lexicon lists error names without assigning HTTP statuses. The experiment covers the unary transport boundary. AT-specific string formats, full record decoding, signed-in requests, and streaming bodies have separate contracts.[^query-labels][^update-handle][^get-repo][^probe]

| Fixture                                                                                                   | Direct `HttpClient`                                                                                    | Generated `HttpApiClient`                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `queryLabels` with repeated `uriPatterns`, a cursor containing reserved characters, and an explicit limit | Preserved and escaped the query values. Rejected a limit above 250 before transport.                   | Same.                                                                                                                                                                                                                             |
| `queryLabels` with no limit and a success body containing an extra field                                  | Sent the Lexicon default `limit=50`. The decoded value dropped the extra field.                        | Omitted `limit` with the optional field schema. The decoded value also dropped the extra field.                                                                                                                                   |
| `updateHandle` JSON request and empty HTTP 200                                                            | Sent the expected JSON body and MIME type. Returned `undefined`.                                       | Same with `HttpApiSchema.Empty(200)` in the endpoint definition.                                                                                                                                                                  |
| `getRepo` buffered bytes, served as CAR and then as `text/plain`                                          | Returned the exact bytes for CAR and rejected the wrong MIME type.                                     | Returned the exact bytes in both cases with a single binary decoder for HTTP 200.                                                                                                                                                 |
| `RepoNotFound` and `RepoTakendown` on the same HTTP 400 with `Retry-After`                                | One error type carried the wire name, message, status and retry header. The name is typed as `string`. | A declared literal schema distinguished the names. The typed error carried the body alone, even with `decoded-and-response`.                                                                                                      |
| Unknown error name on 400, JSON error on 429, and plain text on 502                                       | Preserved both JSON names and surfaced the plain-text case as an unexpected response with its status.  | The strict 400 schema failed with a status error and a decoding cause. Undeclared 429 and 502 yielded HTTP decode errors with the response attached. `response-only` plus the shared XRPC decoder reproduced the direct fallback. |

Both paths reuse Effect Schema's output parsing. The observed loss of extra fields is a codec choice to address independently of transport selection. For the direct path, content-type enforcement and error metadata are explicit code. On the generated path, a Lexicon adapter still needs to materialize defaults and choose an error strategy across statuses. A response guard can enforce media type before generated decoding, or a raw response can go through a shared XRPC decoder when both success and failure need protocol-specific policy.[^probe][^clients][^http-api][^schema-parse][^xrpc]

The direct client handles the replayed fallback cases in one shared response check. Generated `HttpApi` provides literal types for configured errors and can reuse the shared check in raw response mode, where the caller also takes over success decoding. The [streaming comparison](xrpc-streaming.md) extends the replay to wildcard media and cancellation. The [fake-session comparison](xrpc-oauth-replay.md) uses the shared transport boundary to classify auth responses before endpoint decoding.[^probe][^clients]

## Where policy belongs

- Resolve the intended target before attaching credentials. Consider a public client bound to an AppView and a separate session-aware client that routes to the account's PDS. Auth signs or decorates the fully resolved request, while session persistence and refresh live in the auth layer. AT Protocol OAuth requires its profile's metadata discovery, PKCE, PAR, and DPoP behavior. A generic bearer-token middleware covers only some other auth schemes.[^xrpc][^oauth]
- Give callers distinct typed failure reasons for transport, remote XRPC error, unexpected status or content type, and schema encoding or decoding errors. Preserve status and headers where they inform retry and diagnostics. Retain the server's unknown error names, since HTTP status alone cannot distinguish them.[^http-response][^xrpc]
- Use semantic retries where the caller can tell a query from a write and has a replayable body. A session refresh or DPoP nonce challenge follows its own protocol rules. Test redirect, rate-limit, and error decoding behavior on fixtures before sharing a retry policy.[^xrpc][^oauth]

[GraphQL codegen](graphql-codegen.md) shows operation-first generation and transport injection. [Streams and resources](streams-and-resources.md) covers subscription lifetimes and query pagination.

[^xrpc]: [AT Protocol XRPC specification](https://atproto.com/specs/xrpc)

[^oauth]: [AT Protocol OAuth specification](https://atproto.com/specs/oauth)

[^http-client]: [Effect 4.2.0 HttpClient](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/http/HttpClient.ts)

[^http-response]: [Effect 4.2.0 HTTP response model](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/http/HttpClientResponse.ts)

[^http-api]: [Effect 4.2.0 HttpApiClient](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/http-api/HttpApiClient.ts)

[^schema-parse]: [Effect 4.2.0 Schema parse options](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/SchemaAST.ts)

[^http-tests]: [Effect 4.2.0 HttpApiClient tests](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/test/httpapi/HttpApiClient.test.ts)

[^query-labels]: [Pinned queryLabels Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/label/queryLabels.json)

[^update-handle]: [Pinned updateHandle Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/identity/updateHandle.json)

[^get-repo]: [Pinned getRepo Lexicon](https://github.com/bluesky-social/atproto/blob/941254a16eff3521541b00235d0fce711bdf7b22/lexicons/com/atproto/sync/getRepo.json)

[^probe]: Fixture runner in the archived `xrpc/compare.ts`.

[^clients]: Client comparison in the archived `xrpc/clients.ts`.
