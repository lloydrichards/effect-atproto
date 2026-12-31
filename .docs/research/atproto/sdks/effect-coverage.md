---
type: Analysis
title: SDK responsibilities and interoperability
description: Which behavior belongs to the Effect SDK, its upstream dependencies and the application.
status: draft
tags: [effect, typescript, interoperability, migration]
sources:
  - id: package
    resource: ../../../../packages/effect-atproto/package.json
    title: Public entry points and dependency boundaries
  - id: generator
    resource: ../../../../packages/core/src/LexiconGenerator.ts
    title: Effect Lexicon generation
  - id: schema-probe
    resource: ../../../../test/reference-pds/schema-probe.mjs
    title: Generated Effect and official schema comparisons
  - id: fixture-baseline
    resource: ../../../../test/interop/README.md
    title: Pinned syntax exceptions and data model checks
  - id: official
    resource: https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff
    title: TypeScript SDK, protocol Lexicons, PDS and AppView
  - id: bluesky
    resource: https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75
    title: Bluesky SDK and application Lexicons
  - id: indigo
    resource: https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd
    title: Go Relay and Tap
  - id: interop
    resource: https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b
    title: Protocol interoperability fixtures
---

# SDK responsibilities and interoperability

## What to own and what to reuse

Publish one `effect-atproto` package so generated code, applications and platform adapters share the same protocol types. Keep core, OAuth and Bluesky as private workspaces. Separate entry points let a public read avoid the repository backend and platform OAuth clients.[^package]

| Responsibility              | Decision                                                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identifiers and wire values | Keep syntax and [data codecs](../protocol/lexicon-and-data-model.md) pure. Put network access and freshness policy in the [identity resolver](../protocol/identity.md).                                       |
| HTTP and WebSocket calls    | Generate [XRPC descriptors](../effect/xrpc-api-design.md) shared by callers and handlers. Applications choose destinations, proxy and labeler preferences.                                                    |
| Authorization               | Wrap official browser and Node clients behind [Sessions](../effect/oauth-client-api-design.md). Let the application choose the grant and protect its storage.                                                 |
| Repository access           | Keep remote record operations in `Repo`. Delegate tree mutation and proof handling to the optional `@atproto/repo` backend behind `SignedRepo`. The host owns [durable commits](../protocol/repositories.md). |
| Updates                     | Expose raw subscription descriptors. Each service owns [verification, checkpoints and recovery](../protocol/synchronization.md).                                                                              |
| Bluesky                     | Accept the caller's client or bound account. Keep the legacy Agent session model, rich text and moderation policy out of the protocol core.                                                                   |

## Generating a custom collection

Keep `effect-atproto/lexicon-generator` separate from the runtime entry. A second package would introduce another version to coordinate while generated code still needs the SDK. The application chooses, pins and reviews its Lexicons. Generation consumes named JSON texts or decoded documents without fetching schemas. File helpers use the caller's Effect services so platform failures stay distinct from generation errors.[^generator]

Generate public Effect schemas and descriptors. Report unsupported definitions at their source location. Silently weakening one field can make a generated collection accept invalid writes.

## Generated schema parity

The official parser in the comparison retains an undeclared query cursor. Our router binds declared parameters only. The same parser accepts February 29 in a non-leap year. The SDK rejects that date. Recheck both differences on parser upgrades. Agreement on one collection cannot establish full catalog coverage.[^schema-probe]

When a fixture and the protocol disagree, follow the specification and record the particular exception. Generic CID examples can exceed the protocol's permitted codecs or text encodings. An NSID can fit the total length limit while its domain authority exceeds its own limit.[^fixture-baseline]

## Assessment revisions

Use the official Lex libraries for schema comparisons and the Bluesky SDK for application behavior. Indigo supplies a separate Relay implementation. The original assessment used atproto `c359beb`, bsky `54361bc`, indigo `1d18feb` and interop fixtures `056e574`.[^official][^bluesky][^indigo][^interop]

For installed behavior, inspect the version in the lockfile. For an upstream comparison, record the revision that supports the finding. A checkout used for a previous assessment can differ from either.

[^package]: The distribution defines public entry points and optional peers.

[^generator]: The generator separates source acquisition from code generation.

[^schema-probe]: The independent consumer compares both generated parsers on the same inputs.

[^fixture-baseline]: The fixture guide gives the specification rationale for each exception.

[^official]: [AT Protocol package inventory](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/README.md)

[^bluesky]: [Bluesky SDK](https://github.com/bluesky-social/bsky/tree/54361bce6296160fee0f836b992013e9cdf40b75/packages/sdk)

[^indigo]: [Indigo Relay](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/relay)

[^interop]: [AT Protocol interop fixtures](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b)
