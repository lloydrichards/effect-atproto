import { buildAtprotoLoopbackClientMetadata } from "@atproto/oauth-client-browser";
import { Effect, Option, Predicate, Redacted } from "effect";
import { Sessions } from "effect-atproto/oauth";
import { BrowserSession, layer } from "effect-atproto/oauth/browser";

export const live = (host: NonNullable<Document["defaultView"]>) =>
  layer({
    host,
    namespace: "consumer",
    handleResolver: "https://resolver.example.com",
    clientMetadata: buildAtprotoLoopbackClientMetadata({
      redirect_uris: ["http://127.0.0.1:8888/callback"],
      scope: "atproto",
    }),
  });

export const probe = (host: NonNullable<Document["defaultView"]>) =>
  Effect.gen(function* () {
    const browser = yield* BrowserSession;
    const sessions = yield* Sessions;

    if (Option.isSome(yield* browser.selected)) return false;

    if (
      Redacted.value(browser.binding) !==
      host.sessionStorage.getItem("consumer.binding")
    )
      return false;

    if (Option.isNone(browser.callback)) return false;
    const params = browser.callback.value;

    if (params.getAll("state").length !== 2) return false;
    const failure = yield* Effect.flip(sessions.completeLogin(params, browser));

    return (
      Predicate.isTagged(failure, "OAuthLoginError") &&
      failure.reason === "callback"
    );
  });
