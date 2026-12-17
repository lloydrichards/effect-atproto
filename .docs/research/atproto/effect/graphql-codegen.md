---
type: Implementation
title: Effect GraphQL codegen and runtime
description: GraphQL provides a version-matched example of compiling an external IDL to typed Effect client operations.
tags:
  - effect
  - codegen
  - schema
sources:
  - id: generator
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/tools/graphql-generator/README.md
    title: Effect 4.2.0 GraphQL generator README
  - id: generator-tests
    resource: https://github.com/Effect-TS/effect/tree/effect@4.2.0/packages/tools/graphql-generator/test
    title: Effect 4.2.0 GraphQL generator tests
  - id: client
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/graphql/GraphQLClient.ts
    title: Effect 4.2.0 GraphQL client
  - id: protocol
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/graphql/GraphQLProtocol.ts
    title: Effect 4.2.0 GraphQL transports
  - id: guide
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/52_graphql/10_basics.ts
    title: Effect GraphQL client example with auth and cursor pagination
  - id: testing
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/52_graphql/20_testing.ts
    title: Effect GraphQL client testing example
  - id: lexicon
    resource: https://atproto.com/specs/lexicon
    title: AT Protocol Lexicon specification
---

# Effect GraphQL codegen and runtime

The experimental `effect/graphql` client is a close precedent for a generated Effect SDK. The external contract lives in a GraphQL schema and operation documents. The separate `@effect/graphql-generator` builds modules containing operation descriptors, Effect Schemas for variables and selected results, and operation groups. Custom scalars can bind to project-defined Schema codecs. The named operation methods come from `GraphQLClient.make(group)` at runtime.[^generator][^client]

The client encodes variables, invokes a `GraphQLProtocol` service through operation middleware, and interprets the response using the operation's schemas. Transport implementations return a raw body with available status and headers. They use HTTP for query and mutation operations and support subscription transports. Middleware attached to a group appears as a client dependency. The example wires an authorization middleware, an HTTP protocol layer, and a Fetch HTTP layer.[^client][^protocol][^guide]

The two test seams exercise different code. `GraphQLClient.layerTest` supplies operation handlers that accept and return application values. To exercise encoding, decoding, and middleware, build the real typed client over scripted transport responses. The generator's tests cover emitted code, diagnostics, and execution against the runtime.[^testing][^generator-tests]

## What transfers to AT Protocol

Generate small, pure operation descriptors from pinned Lexicons and build methods over a shared [XRPC client](xrpc-client.md). Keep the generator outside the runtime dependency path. Candidate descriptor fields include NSID, operation kind, parameter and body codecs, declared response encoding, output decoder, and named errors. A subscription descriptor shares schema metadata and routes to a [separate stream path](streams-and-resources.md).

Lexicon uses fully qualified NSID references, optional local fragments, AT-specific formats and representations, and open unions by default. Generate or resolve a reference by its canonical identifier. An open union fallback should require a well-formed unknown `$type` and valid AT data. A malformed payload for a known `$type` should still fail its known schema. The [open union probe](../lexicon-open-union-probe.md) tests the difference in Effect Schema.[^lexicon]

GraphQL's per-operation Schema inference and its test seam are reusable design ideas. XRPC endpoints already use published NSIDs plus GET queries and POST procedures. Their error envelopes, endpoint resolution, federation, and auth require XRPC-specific behavior.

[^generator]: [Effect 4.2.0 GraphQL generator README](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/tools/graphql-generator/README.md)

[^generator-tests]: [Effect 4.2.0 GraphQL generator tests](https://github.com/Effect-TS/effect/tree/effect@4.2.0/packages/tools/graphql-generator/test)

[^client]: [Effect 4.2.0 GraphQL client](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/graphql/GraphQLClient.ts)

[^protocol]: [Effect 4.2.0 GraphQL transports](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/graphql/GraphQLProtocol.ts)

[^guide]: [Effect GraphQL client example with auth and cursor pagination](https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/52_graphql/10_basics.ts)

[^testing]: [Effect GraphQL client testing example](https://github.com/Effect-TS/effect/blob/effect@4.2.0/ai-docs/src/52_graphql/20_testing.ts)

[^lexicon]: [AT Protocol Lexicon specification](https://atproto.com/specs/lexicon)
