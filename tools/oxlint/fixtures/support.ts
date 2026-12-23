import { Data, Effect } from "effect";

class Conflict extends Data.TaggedError("Conflict")<{ cause: unknown }> {}

export const wrapped = new Conflict({
  cause: new Error("changed"), // expect eslint(no-restricted-globals)
});
export const host = globalThis.fetch.preconnect; // expect eslint(no-restricted-globals) eslint(no-restricted-globals)
export const env = process.env; // expect eslint(no-restricted-globals)
export const runtime = Bun.argv; // expect eslint(no-restricted-globals)
export const href = location.href; // expect eslint(no-restricted-globals)
export const page = window.name; // expect eslint(no-restricted-globals)
export const nodeFetch = global.fetch("/"); // expect eslint(no-restricted-globals)
export const lookup = fetch("/"); // expect eslint(no-restricted-globals)
export type Transport = () => Promise<Response>; // expect typescript(no-restricted-types)
export const shadow = (Error: () => number) => Error();
export const typed = Effect.fail(new Conflict({ cause: 1 }));

import { Effect as E } from "effect";
import * as F from "effect/Effect";
import { tryPromise as fromPromise } from "effect/Effect"; // expect boundary(interop)
export const fromPeer = fromPromise;
export const alias = E.try; // expect boundary(interop)
export const direct = F["promise"]; // expect boundary(interop)
export const { tryPromise: call } = E; // expect boundary(interop)
export const local = (Effect: { promise: () => number }) => Effect.promise();
export const run = E.runPromise; // expect boundary(interop)
export const bad = E.fail("bad"); // expect boundary(typed-failure)
export const mapped = F.mapError(() => "bad"); // expect boundary(typed-failure)
export const focus = Effect.sync(() => document.hasFocus()); // expect eslint(no-restricted-globals)

import type { runPromise } from "effect/Effect";
import { type runSync } from "effect/Effect";

export type Runner = typeof runPromise | typeof runSync;
export const lazy = Effect.failSync(() => "bad"); // expect boundary(typed-failure)
export const typedLazy = Effect.failSync(() => new Conflict({ cause: 1 }));

const message = "invalid" as const;
const fail = Effect.fail;
export const constantFailure = fail(message); // expect boundary(typed-failure)
export const delayed = Effect.failSync(() => message); // expect boundary(typed-failure)
export const messageOnly = E.mapError(job, (err) => err.message); // expect boundary(typed-failure)
export const returned = F.mapError((err) => {
  const text = err["message"];
  return text; // expect boundary(typed-failure)
});
const discard = () => message; // expect boundary(typed-failure)
export const constantMapper = E.mapError(job, discard);
export const forwarded = E.mapError(job, (err) => err);
export const translated = E.mapError(job, (cause) => new Conflict({ cause }));
export const other = E.mapError(job, () => config.message);
export const shadowed = (fail: Function) => fail(message);
export const tag = E.catchTag(job, "Bad", (err) => E.fail(err.message)); // expect boundary(typed-failure)
export const tags = E.catchTags(job, {
  Bad: (err) => E.fail(err.message), // expect boundary(typed-failure)
});
export const recover = E.catchTag(job, "Bad", (err) => E.succeed(err.message));
export const projected = E.mapError(job, ({ message }) => message); // expect boundary(typed-failure)
export const renamed = E.mapError(job, ({ message: text }) => text); // expect boundary(typed-failure)
export const reason = E.catchReason(
  job,
  "Bad",
  "Slow",
  (_, err) => E.fail(err.message), // expect boundary(typed-failure)
);
export const reasons = E.catchReasons(job, "Bad", {
  Slow: (_, { message }) => E.fail(message), // expect boundary(typed-failure)
});
export const fallback = E.catchReason(
  job,
  "Bad",
  "Slow",
  (reason) => E.fail(reason.message), // expect boundary(typed-failure)
  (_, err) => E.fail(err.message), // expect boundary(typed-failure)
);
export const fallbackCases = E.catchReasons(
  job,
  "Bad",
  { Slow: (reason) => E.fail(reason.message) }, // expect boundary(typed-failure)
  (_, err) => E.failSync(() => err.message), // expect boundary(typed-failure)
);
export const lazyTag = E.catchTag(
  job,
  "Bad",
  (err) => E.failSync(() => err.message), // expect boundary(typed-failure)
);
export const destructured = E.mapError(job, (err) => {
  const { message: text } = err;
  return text; // expect boundary(typed-failure)
});
function drop(err) {
  return E.fail(err.message); // expect boundary(typed-failure)
}
export const declared = E.catchTags(job, { Bad: drop });
export const success = E.catchReason(job, "Bad", "Slow", (_, err) =>
  E.succeed(err.message),
);
export const safeMessage = E.catchTag(job, "Bad", () =>
  E.failSync(() => other.message),
);
