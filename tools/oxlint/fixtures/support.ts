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
export const focus = Effect.sync(() => document.hasFocus()); // expect eslint(no-restricted-globals)
