import { Data, Effect, Fiber, Option } from "effect";
import { assert, type TestContext } from "vitest";

export function expectSpan<A>(span: Option.Option<A>) {
  if (Option.isNone(span)) assert.fail("Expected a matching trace span");

  return span.value;
}

// Vitest can abandon a timed-out callback before its Effect finalizers finish.
// Join the interrupted fiber during teardown without replaying the test failure.
export const runFixture =
  (context: TestContext) =>
  <A, E>(program: Effect.Effect<A, E>) => {
    const fiber = Effect.runFork(program, { signal: context.signal });
    context.onTestFinished(
      () => Effect.runPromise(Fiber.interrupt(fiber)),
      30_000,
    );

    return Effect.runPromise(Fiber.join(fiber));
  };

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
