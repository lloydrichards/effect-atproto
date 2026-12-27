---
name: atproto-design
description: Design or review Effect AT Protocol package boundaries, public modules, internal implementations, package exports, and Effect service ownership. Use when adding, moving, or changing what consumers import or provide.
---

# Package and service design

Read the [project guide](../../../.docs/README.md), the owning workspace README and manifest, and the current callers. For Effect code, follow the [version-matched Effect guidance](../../../.docs/agents/effect-guidance.md). For protocol work, start with the relevant [AT Protocol research](../../../.docs/research/atproto/index.md) and check which layer owns the contract.

## Choose the owner

- Put protocol concepts such as XRPC in `packages/core`. Keep this project's shared HTTP API contracts in `packages/domain`, next to the schemas and types the client and server share. App startup, runtime configuration, and presentation belong to the apps that use them.
- Group schemas, types, errors, functions, and services by the concept callers use. Give each concept a small surface with one owner for validation, ordering, and resource lifetime. Keep pure operations as functions. Use a service when it owns dependencies, shared state, or scoped work.
- Capture construction-time dependencies in the Layer. Leave runtime choices such as the HTTP client at the app's composition boundary. Keep an operation's Effect requirements visible when callers supply them per use, such as the services needed by schemas passed to XRPC queries.

## Review the service lifetime

- Trace the first call and concurrent calls. Acquire shared dependencies once in the owning Layer. Defer expensive optional work when unrelated operations can succeed without it. For a cache, identify the owner, key, invalidation and whether a failed load can be retried. Keep account-specific state isolated.
- Check what happens if acquisition fails halfway, the caller interrupts a stream or the Layer closes. Register cleanup as resources are acquired. Keep expected construction failures typed and distinguish them from invalid programmer configuration.
- At the public boundary, expose the smallest failure information a caller can use to recover. Keep SDK exceptions and raw storage rows in their adapters. Choose a stable operation span where it helps diagnose I/O and keep pure inner loops cheap.

## Lay out a package

- Give a public concept a named module under `src/`, such as `src/XrpcClient.ts`. Keep short implementations in that module. Put implementation code that needs its own file in `src/internal/`. Mark cross-file internal exports with `/** @internal */` and keep them out of the package entry points.
- Keep public declarations and service shapes in the public module. If construction moves inside, delegate through an explicitly typed boundary. Internal code may import types from its owning public module. Keep runtime imports pointing from the public module to its implementation, and avoid cycles between concepts.
- Prefer explicit, named `package.json` subpaths for new packages, backed by a public module per concept. Follow the owning package's established entry points for existing packages. `@repo/domain/Post` resolves to source and `@effect-atproto/core` publishes named modules from `src/index.ts` with matching compiled subpaths. Keep the root entry's named exports working when adding a subpath. Match export targets to what the package ships, and use `.js` in compiled ESM relative imports.
- Keep the surface limited to intended consumer contracts. Tests exercise the same entry points. A helper needed only by a test stays private.

## Check the boundary

Review the manifest and, for a compiled package, its emitted JavaScript and declarations. Verify that consumer imports, required Layers, and typed errors still work. For changes to the compiled AtProto entry, run `bun run example` from `packages/core` and check the affected imports. Follow the [testing skill](../atproto-testing/SKILL.md) for coverage under `test/` and the [JSDoc skill](../atproto-jsdocs/SKILL.md) for the public declarations. Run `bun run check` from the repository root.

Adapted from [Stack Effect package design](https://github.com/lloydrichards/stack-effect/blob/main/.agents/skills/stack-effect-design/SKILL.md).
