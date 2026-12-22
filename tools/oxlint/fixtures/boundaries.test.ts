import { Effect } from "effect";

export const fake = () => Promise.resolve(1); // expect eslint(no-restricted-globals)
export const control = Effect.gen(function* () {
  const pending = Promise.withResolvers<void>(); // expect eslint(no-restricted-globals)
  yield* Effect.void;
  pending.resolve();
});
