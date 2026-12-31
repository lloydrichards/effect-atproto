/**
 * Carries canonical OAuth requests through a single browser-facing dev port.
 */
import { Context, Data, Effect, Layer } from "effect";
import type { FetchHttpClient } from "effect/http";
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

export class BrowserFailure extends Data.TaggedError("BrowserFailure")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

type Fetch = typeof FetchHttpClient.Fetch.Service;

export function rejectDestination() {
  const blocked = Effect.fail(
    new BrowserFailure({
      message: "This destination is outside the demo grant.",
    }),
  );

  return Effect.runPromise(blocked);
}

const proxyFetch =
  (host: Window): Fetch =>
  (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const target = origins.get(url.origin);

    if (target === undefined) return rejectDestination();

    const proxy = new URL(
      "/__preview/" + target + url.pathname + url.search,
      host.location.origin,
    );

    const send = (body?: ArrayBuffer) =>
      host.fetch(proxy, {
        method: request.method,
        headers: request.headers,
        signal: request.signal,
        body: body ?? null,
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
      });

    return request.body === null ? send() : request.arrayBuffer().then(send);
  };

const authorizationUrl = (url: URL, origin: string) => {
  if (!previewCallback) return url.href;

  const target = origins.get(url.origin);

  if (
    (target !== "issuer-a" && target !== "issuer-b") ||
    url.pathname !== "/oauth/authorize"
  )
    return undefined;

  const proxy = new URL(url.pathname + url.search, origin);
  proxy.searchParams.set("preview_issuer", target);

  return proxy.href;
};

const accountKey = "atproto-preview-account";

const storageFailure = (cause: unknown) =>
  new BrowserFailure({ message: "Couldn’t access the saved account.", cause });

function browser(host: Window) {
  const { origin } = host.location;

  return {
    origin,
    appViewOrigin:
      import.meta.env.VITE_READ_ONLY === "1" ? origin : appViewOrigin,
    fetch: previewCallback ? proxyFetch(host) : host.fetch.bind(host),
    document: host.document,
    focus: (id: string) =>
      Effect.sync(() => host.document.getElementById(id)?.focus()),
    frame: (show: (page: Document, height: number) => void) =>
      host.requestAnimationFrame(() => show(host.document, host.innerHeight)),
    readAccount: Effect.try({
      try: () => host.localStorage.getItem(accountKey),
      catch: storageFailure,
    }),
    saveAccount: (did: string) =>
      Effect.try({
        try: () => host.localStorage.setItem(accountKey, did),
        catch: storageFailure,
      }),
    authorize: (url: URL) => {
      const href = authorizationUrl(url, origin);

      return href === undefined
        ? Effect.fail(
            new BrowserFailure({
              message: "This authorization page is outside the demo.",
            }),
          )
        : Effect.try({
            try: () => host.location.assign(href),
            catch: (cause) =>
              new BrowserFailure({
                message: "Couldn’t open the sign-in page.",
                cause,
              }),
          });
    },
  };
}

/** Capture the host only during hydration. Prerendering has no browser. */
export class Browser extends Context.Service<
  Browser,
  ReturnType<typeof browser>
>()("@repo/client/Browser") {
  private static readonly make = (host: Window) =>
    Effect.sync(() => browser(host));

  static readonly layer = (host: Window) => Layer.effect(this, this.make(host));
}
