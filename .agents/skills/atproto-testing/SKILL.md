---
name: atproto-testing
description: Design, write, review, or move tests for Effect AT Protocol packages and apps. Use to choose the public contract, owning workspace, test location, and observable assertions.
---

# Test public contracts

Identify the caller, the promise it relies on, and the regression a test should catch. Exercise the smallest public surface that exposes the regression. Read the workspace README and [test runner setup](../../../.docs/agents/testing.md).

## Place tests by owner

- Put package tests in the owning workspace's `test/<PublicModule>.test.ts`. Match the name to the public module under test. For example, test `Repo.collection` through the `effect-atproto` entry in `packages/atproto/test/Collection.test.ts`. Use the package entry point to identify public modules. Give each a matching suite for its own guarantees. Place cross-module scenarios in a named integration suite when no single public module owns the outcome. Avoid placeholder tests for exports or re-exports. Share protocol samples and test utilities under `test/fixtures/` or `test/support/` as needed.
- Test cross-app behavior in the workspace that owns the boundary, such as HTTP requests against the server or user interactions through the client. Keep cross-runtime compatibility with the stock PDS in the isolated [reference suite](../../../test/reference-pds/README.md). Use controlled dependencies for the default test suite.
- Import the public entry identified by the package's `exports`. For source-level tests of a compiled package, the source module behind that entry is also valid. For example, `../src/index.js` exercises the named exports of the `effect-atproto` root while you develop. Verify the built entry using the package specifier when the build or packaging is part of the contract. Never import from `src/internal/`, test internal helpers directly, or export them to make them testable.

## Trace the contract

- Link the relevant specification section or bundled Lexicon beside each group of wire tests. Distinguish protocol requirements from SDK choices and compatibility with particular implementations. Name the specific outcome a change would break.
- Keep independent wire examples even when a round trip passes. The encoder and decoder can share the same mistake. For the SDK, `bun run test:fixtures` owns the pinned syntax and JSON classifications, including [documented differences](../../../test/interop/README.md). The CBOR suite owns the official bytes and block CIDs. Add local examples for distinct guarantees such as preserving spelling or rejecting data before dispatch.
- For generated code, compile and run representative outputs against the consumer API. Keep checks for deterministic generation, actionable diagnostics and required artifact properties. Avoid assertions on helper names or formatting. The SDK's `pack:check` compiles the examples in `test/fixtures/lexicons`.

## Assert observable behavior

- Run the real public operation. Substitute the nearest external dependency with a test Layer, fake transport, or small fixture. For XRPC, supply controlled responses through the HTTP boundary and assert the decoded value or typed error. Check the request method, encoded parameters, status, or remote error name when the contract depends on it.
- Prefer a real in-process router for successful client and server exchanges. Keep a controlled transport for invalid wire data, failure timing and interruption. Use a local server on an ephemeral port when connection behavior matters. Exercise application policies such as cursor deduplication through the application that implements them.
- Check values, error tags and meaningful fields, emitted events, and resource cleanup from the caller's perspective. For timing behavior, use a controlled clock. Observe resource release after closing the owning scope. Assert call order or count when callers or the wire protocol depend on it.
- When testing cancellation, fork the operation and wait for a readiness signal from the child. From the parent, call `Fiber.interrupt(child)`, then inspect the exit with `Fiber.await(child)` and assert that its cause includes interruption.
- Use the workspace's Vitest setup. For Effect tests, return `Effect.runPromise` from a test and provide the Layers it needs. Use `Effect.flip` or `Effect.result` for expected failures, and `Effect.exit` to inspect defects. Use `expectTypeOf` for API inference guarantees and ensure the workspace type check includes those tests.
- For a host that can abandon a callback on timeout, propagate cancellation and wait for finalizers during teardown. Check the observable result, such as whether a port can be rebound, before the next test starts. Exercise interruption during acquisition as well as normal use.
- Use an isolated real database for constraint, transaction and restart behavior. For shared or lazy services, exercise concurrent first use, failed initialization and independent scopes. Coordinate with Deferred or a controlled dependency and make unexpected calls fail.

## Choose examples and properties

- Use Effect `Arbitrary` when a law holds across a family of inputs. Derive inputs from a bounded schema with `Arbitrary.schema`. The SDK's [check helper](../../../packages/atproto/test/support/properties.ts) runs effectful properties and reports shrunk failures and replay information.
- Generate data independently of the operation under test. Compare observable results with the original input, an independent model or a reference fixture. Include critical limits explicitly when random sampling could miss them. Keep named examples for distinct protocol errors, resource lifetimes and compatibility cases.
- Keep descriptor inference and negative TypeScript cases with the owning public contract. Run the type checker to verify them. A passing runtime assertion cannot establish a compile-time restriction.

## Move or consolidate coverage

When moving a suite out of `src/`, carry over its inputs and observable assertions. Check that Vitest discovers the new path and that the TypeScript project checks `test/` without emitting it into the package build. When removing overlap, identify the retained case that catches the same defect. Keep distinct failure, compatibility, concurrency, and cleanup cases. Where practical, verify a regression case against the broken and fixed behavior.

Run `bun run check` and `bun run test` from the root for SDK changes. The root suite includes Bun integration tests and Node package tests. The SDK's own `test` task runs the Node suite. Use `test:integration` in that workspace for loopback HTTP tests. Run the root `bun run test:interop` for wire changes and the package's `pack:check` for generated or published artifacts. See [package design](../atproto-design/SKILL.md) for identifying public entry points and checking a compiled export.

Adapted from [Stack Effect test design](https://github.com/lloydrichards/stack-effect/blob/main/.agents/skills/stack-effect-testing/SKILL.md).
