import type { OAuthSession } from "@atproto/oauth-client-browser";
import { Identity, XrpcClient } from "@effect-atproto/core";
import { Array as Arr, Data, Effect, Option, String as Text } from "effect";
import type { FetchHttpClient } from "effect/http";
import { rejectDestination } from "./PreviewTransport";

type Fetch = typeof FetchHttpClient.Fetch.Service;

class DemoOAuthError extends Data.TaggedError("DemoOAuthError")<{
  readonly reason: "grant" | "send";
}> {}

// Keep SDK exceptions and rejected promises out of browser errors and traces.
const call = <A>(reason: DemoOAuthError["reason"], run: () => PromiseLike<A>) =>
  Effect.callback<A, DemoOAuthError>((resume) => {
    void run().then(
      (value) => resume(Effect.succeed(value)),
      () => resume(Effect.fail(new DemoOAuthError({ reason }))),
    );
  }).pipe(
    Effect.catchDefect(() => Effect.fail(new DemoOAuthError({ reason }))),
  );

// The peer rebuilds the Request on refresh. Carry the bound origin with that
// request so concurrent writes never consult another account's selection.
const expectedPds = "x-demo-expected-pds";

export const guardWrites =
  (send: Fetch): Fetch =>
  (input, init) => {
    const request = new Request(input, { ...init, redirect: "error" });
    const target = new URL(request.url);
    const expected = request.headers.get(expectedPds);

    request.headers.delete(expectedPds);

    if (
      expected !== null ||
      (request.method === "POST" && Text.startsWith(target.pathname, "/xrpc/"))
    ) {
      if (
        expected !== target.origin ||
        !Text.startsWith(request.headers.get("authorization") ?? "", "DPoP ") ||
        !request.headers.get("dpop")
      )
        return rejectDestination();
    }

    return send(request);
  };

export const bindWrites = Effect.fn("BrowserLogin.bindWrites")(function* (
  session: OAuthSession,
) {
  const document = Identity.parseWebDid(session.did, {
    allowDevelopment: true,
  });

  const info = yield* call("grant", () => session.getTokenInfo());

  if (
    Option.isNone(document) ||
    info.sub !== session.did ||
    !Arr.contains(Text.split(info.scope, " "), "atproto") ||
    URL.parse(info.aud)?.origin !== document.value.url.origin
  )
    return yield* new DemoOAuthError({ reason: "grant" });

  return yield* XrpcClient.fromSession({
    origin: info.aud,
    send: (url, init) => {
      const target = new URL(url);
      const headers = new Headers(init.headers);
      headers.set(expectedPds, target.origin);

      return call("send", () =>
        session.fetchHandler(
          `/${Text.slice(target.pathname, 1)}${target.search}`,
          { ...init, headers },
        ),
      );
    },
  });
});
