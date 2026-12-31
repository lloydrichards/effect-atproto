import { buildAtprotoLoopbackClientMetadata } from "@atproto/oauth-client-browser";
import { Effect, Option, Predicate, Schema } from "effect";
import { type Syntax, Xrpc } from "effect-atproto";
import { Sessions } from "effect-atproto/oauth";
import { BrowserSession, layer } from "effect-atproto/oauth/browser";

const publish = Xrpc.procedure("com.example.note.publish", {
  input: Xrpc.json(Schema.String),
});

export const write = Effect.gen(function* () {
  const browser = yield* BrowserSession;
  const sessions = yield* Sessions;
  const selected = yield* browser.selected;

  if (Option.isNone(selected)) return "signed-out";

  const account = yield* sessions.restore(selected.value);

  const error = yield* Effect.flip(
    account.client.procedure(publish, { input: "hello" }),
  );

  return Predicate.isTagged(error, "XrpcSessionTransportError") &&
    Predicate.isTagged(error.reason, "Send") &&
    Predicate.isTagged(error.reason.cause, "OAuthRestoreError")
    ? error.reason.cause.reason
    : error._tag;
});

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
