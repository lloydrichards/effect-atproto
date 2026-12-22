export const args = process.argv; // expect eslint(no-restricted-globals)
export const runtime = Bun.argv;
export const browser = window.name; // expect eslint(no-restricted-globals)
export const page = location.href; // expect eslint(no-restricted-globals)
export const dom = document.title; // expect eslint(no-restricted-globals)
export const lookup = fetch("/"); // expect eslint(no-restricted-globals)
export const native = new Error("bad"); // expect eslint(no-restricted-globals)
