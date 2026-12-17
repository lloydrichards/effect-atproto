/**
 * Carries canonical OAuth requests through a single browser-facing dev port.
 */
import { accounts, appViewOrigin } from "./services";

export const previewCallback =
  import.meta.env.VITE_PREVIEW_CALLBACK || undefined;

const issuers = {
  "issuer-a": import.meta.env.VITE_PREVIEW_ISSUER_A,
  "issuer-b": import.meta.env.VITE_PREVIEW_ISSUER_B,
};

const origins = new Map([
  [appViewOrigin, "appview"],
  [accounts[0].origin, "pds-a"],
  [accounts[1].origin, "pds-b"],
  [issuers["issuer-a"], "issuer-a"],
  [issuers["issuer-b"], "issuer-b"],
]);

export const previewFetch: typeof fetch = (input, init) => {
  if (!previewCallback) return fetch(input, init);

  const request = new Request(input, init);
  const url = new URL(request.url);
  const target = origins.get(url.origin);

  if (target === undefined)
    return Promise.reject(new Error("This destination is outside the demo."));

  const proxy = new URL(
    "/__preview/" + target + url.pathname + url.search,
    window.location.origin,
  );

  const body =
    request.body === null ? Promise.resolve(null) : request.arrayBuffer();

  return body.then((bytes) =>
    fetch(proxy, {
      method: request.method,
      headers: request.headers,
      signal: request.signal,
      body: bytes,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    }),
  );
};

export const previewAuthorizationUrl = (url: URL) => {
  if (!previewCallback) return url.href;

  const target = origins.get(url.origin);

  if (
    (target !== "issuer-a" && target !== "issuer-b") ||
    url.pathname !== "/oauth/authorize"
  )
    throw new Error("This authorization page is outside the demo.");

  const proxy = new URL(url.pathname + url.search, window.location.origin);
  proxy.searchParams.set("preview_issuer", target);

  return proxy.href;
};
