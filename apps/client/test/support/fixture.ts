import { BunFileSystem } from "@effect/platform-bun";
import {
  Data,
  Effect,
  Exit,
  Fiber,
  type FileSystem,
  Option,
  Scope,
} from "effect";
import { assert, type TestContext } from "vitest";

export function expectSpan<A>(span: Option.Option<A>) {
  if (Option.isNone(span)) assert.fail("Expected a matching trace span");

  return span.value;
}

// Vitest can abandon a timed-out callback before its Effect finalizers finish.
// Join the interrupted fiber during teardown without replaying the test failure.
export const runFixture =
  (context: TestContext) =>
  <A, E>(program: Effect.Effect<A, E, FileSystem.FileSystem>) => {
    const fiber = Effect.runFork(
      program.pipe(Effect.provide(BunFileSystem.layer)),
      { signal: context.signal },
    );

    context.onTestFinished(() => Effect.runPromise(Fiber.interrupt(fiber)));

    return Effect.runPromise(Fiber.join(fiber));
  };

// Register cleanup before acquisition. Vitest drains these callbacks in reverse
// order, joining interrupted work before closing the browser and its servers.
export function openFixture<A, E>(
  context: TestContext,
  resource: Effect.Effect<A, E, Scope.Scope | FileSystem.FileSystem>,
) {
  const scope = Scope.makeUnsafe();
  context.onTestFinished(() =>
    Effect.runPromise(Scope.close(scope, Exit.void)),
  );

  return runFixture(context)(Scope.provide(scope)(resource));
}

export class FixtureFailure extends Data.TaggedError("BrowserFixtureFailure")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

// Playwright, Vite, and Bun all expose asynchronous host operations.
export const fixture = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new FixtureFailure({
        message: "Browser fixture operation failed.",
        cause,
      }),
  });

// A failed teardown should fail the test even when its assertions passed.
export const release = (run: () => PromiseLike<void>) =>
  fixture(run).pipe(Effect.orDie);
