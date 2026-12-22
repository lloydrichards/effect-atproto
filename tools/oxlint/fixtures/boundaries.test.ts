import { Effect } from "effect";

export const fake = () => Promise.resolve(1); // expect eslint(no-restricted-globals)
export const control = Effect.gen(function* () {
  const pending = Promise.withResolvers<void>(); // expect eslint(no-restricted-globals)
  yield* Effect.void;
  pending.resolve();
});

export const runner = Effect.runPromise(Effect.void);
export const nested = Effect.sync(() => Effect.runPromise(Effect.void)); // expect boundary(interop)
export const throwing = Effect.sync(() => {
  throw "unexpected"; // expect boundary(typed-failure)
});

import { pipe } from "effect";
import { runSync as run } from "effect/Effect";

export const start = pipe(Effect.succeed(1), run);
export const piped = Effect.sync(() => pipe(Effect.succeed(1), run)); // expect boundary(interop)
export const direct = Effect.sync(() => run(Effect.succeed(1))); // expect boundary(interop)
export const shadow = (run: () => number) => Effect.sync(() => run());
export const typed = Effect.succeed<typeof run | undefined>(undefined);
