---
name: atproto-testing
description: Design, write, review, or move tests for Effect AT Protocol packages and apps. Use to choose the public contract, owning workspace, test location, and observable assertions.
---

# Test public contracts

Identify the caller, the promise it relies on, and the regression a test should catch. Exercise the smallest public surface that exposes the regression. Read the workspace README and [test runner setup](../../../.docs/agents/testing.md).

## Place tests by owner

- Put package tests in the owning workspace's `test/<PublicModule>.test.ts`. Match the name to the public module under test. For example, test `Repo.collection` through the `effect-atproto` entry in `packages/atproto/test/Collection.test.ts`. Group cases for the same contract and environment in that file. Share protocol samples and test utilities under `test/fixtures/` or `test/support/` as needed.
- Test cross-app behavior in the workspace that owns the boundary, such as HTTP requests against the server or user interactions through the client. A live PDS, Relay, or AppView experiment belongs in `experiments/` when it is a research probe. Use controlled dependencies for the default test suite.
- Import the public entry identified by the package's `exports`. For source-level tests of a compiled package, the source module behind that entry is also valid. For example, `../src/index.js` exercises the named exports of the `effect-atproto` root while you develop. Verify the built entry using the package specifier when the build or packaging is part of the contract. Never import from `src/internal/`, test internal helpers directly, or export them to make them testable.

## Assert observable behavior

- Run the real public operation. Substitute the nearest external dependency with a test Layer, fake transport, or small fixture. For XRPC, supply controlled responses through the HTTP boundary and assert the decoded value or typed error. Check the request method, encoded parameters, status, or remote error name when the contract depends on it.
- Check values, error tags and meaningful fields, emitted events, and resource cleanup from the caller's perspective. For timing behavior, use a controlled clock. Observe resource release after closing the owning scope. Assert call order or count when callers or the wire protocol depend on it.
- When testing cancellation, fork the operation and wait for a readiness signal from the child. From the parent, call `Fiber.interrupt(child)`, then inspect the exit with `Fiber.await(child)` and assert that its cause includes interruption.
- Use the workspace's Vitest setup. For Effect tests, return `Effect.runPromise` from a test and provide the Layers it needs. Use `Effect.flip` or `Effect.result` for expected failures, and `Effect.exit` to inspect defects. Use `expectTypeOf` for API inference guarantees and ensure the workspace type check includes those tests.

## Move or consolidate coverage

When moving a suite out of `src/`, carry over its inputs and observable assertions. Check that Vitest discovers the new path and that the TypeScript project checks `test/` without emitting it into the package build. When removing overlap, identify the retained case that catches the same defect. Keep distinct failure, compatibility, concurrency, and cleanup cases. Where practical, verify a regression case against the broken and fixed behavior.

Run `bun run test` from each affected workspace with a test task and `bun run check` from the root. See [package design](../atproto-design/SKILL.md) for identifying public entry points and checking a compiled export.

Adapted from [Stack Effect test design](https://github.com/lloydrichards/stack-effect/blob/main/.agents/skills/stack-effect-testing/SKILL.md).
