import { Effect } from "effect";

export function invalid() {
  throw new TypeError("invalid"); // expect eslint(no-restricted-globals)
}

export function unrelated() {
  throw new Error("other"); // expect boundary(typed-failure) eslint(no-restricted-globals)
}

export const task = Effect.sync(() => {
  throw new TypeError("invalid"); // expect boundary(typed-failure) eslint(no-restricted-globals)
});
