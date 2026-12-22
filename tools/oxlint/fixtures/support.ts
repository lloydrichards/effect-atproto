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
