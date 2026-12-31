import { buildAtprotoLoopbackClientMetadata } from "@atproto/oauth-client-browser";
import { Effect, Option } from "effect";
import type { Syntax } from "effect-atproto";
import { Sessions } from "effect-atproto/oauth";
import { BrowserSession, layer } from "effect-atproto/oauth/browser";

export const visit = (
  host: NonNullable<Document["defaultView"]>,
  login?: Syntax.Did,
) =>
  Effect.gen(function* () {
    const browser = yield* BrowserSession;
    const sessions = yield* Sessions;

    if (login) {
      const url = yield* sessions.beginLogin({
        account: login,
        binding: browser.binding,
        scopes: ["atproto"],
        continuation: "compose",
      });

      return url.href;
    }

    if (Option.isSome(browser.callback)) {
      const receipt = yield* sessions.completeLogin(
        browser.callback.value,
        browser,
      );

      host.history.replaceState(null, "", host.location.pathname);

      return receipt.continuation;
    }

    const selected = yield* browser.selected;

    if (Option.isNone(selected)) return "signed-out";

    const account = yield* sessions.restore(selected.value);
    yield* sessions.signOut(selected.value);

    return account.did;
  });

export const live = (host: NonNullable<Document["defaultView"]>) =>
  layer({
    host,
    namespace: "consumer",
    handleResolver: "https://resolver.example.com",
    clientMetadata: buildAtprotoLoopbackClientMetadata({
      redirect_uris: [host.location.origin + "/callback"],
      scope: "atproto",
    }),
  });
