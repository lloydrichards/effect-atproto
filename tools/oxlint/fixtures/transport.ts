export const href = window.location.href;
export const page = location.href;
export const lookup = fetch("/");
export const node = process.argv; // expect eslint(no-restricted-globals)
export const runtime = Bun.argv; // expect eslint(no-restricted-globals)
export const dom = document.title; // expect eslint(no-restricted-globals)
export const native = Promise.resolve(1); // expect eslint(no-restricted-globals)
