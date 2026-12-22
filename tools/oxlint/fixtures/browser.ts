import { Effect } from "effect";

export const focus = Effect.sync(() => document.hasFocus());
export const href = window.location.href;
export const other = fetch("/"); // expect eslint(no-restricted-globals)
export const bad = new Error("bad"); // expect eslint(no-restricted-globals)
export const env = process.env; // expect eslint(no-restricted-globals)
export const runtime = Bun.argv; // expect eslint(no-restricted-globals)
