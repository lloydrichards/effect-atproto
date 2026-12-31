import { buildAtprotoLoopbackClientMetadata } from "@atproto/oauth-client-browser";
import { Syntax } from "effect-atproto";
import * as BrowserOAuth from "effect-atproto/oauth/browser";
import { LoginError, StoreError } from "effect-atproto/oauth";
import { Context, Duration, Effect, Layer, Option, Schema } from "effect";
import { scope } from "./Status";

export class Browser extends Context.Service<
  Browser,
  BrowserOAuth.BrowserSession["Service"] & {
    readonly navigate: (url: URL) => Effect.Effect<void, LoginError>;
  }
>()("statusphere/Browser") {
  static readonly make = (host: NonNullable<Document["defaultView"]>) => {
    const { location, history } = host;

    return Effect.gen(function* () {
      const browser = yield* BrowserOAuth.BrowserSession;

      if (Option.isSome(browser.callback))
        yield* Effect.sync(() =>
          history.replaceState(null, "", location.pathname + location.search),
        ).pipe(Effect.catchDefect(() => Effect.fail(new StoreError())));

      return Browser.of({
        ...browser,
        navigate: Effect.fn("Browser.navigate")(function* (url) {
          yield* Effect.sync(() => location.assign(url.href)).pipe(
            Effect.catchDefect(() =>
              Effect.fail(new LoginError({ reason: "discovery" })),
            ),
          );
          // Returning from a canceled navigation leaves the page alive.
          yield* Effect.sleep(Duration.seconds(5));
        }),
      });
    });
  };

  static readonly layer = (host: NonNullable<Document["defaultView"]>) => {
    const { location } = host;

    const sessions = BrowserOAuth.layer({
      host,
      namespace: "statusphere",
      handleResolver: "https://public.api.bsky.app",
      clientMetadata: buildAtprotoLoopbackClientMetadata({
        redirect_uris: [`http://127.0.0.1:${location.port}/`],
        scope,
      }),
      promptConsent: ({ account }) => Schema.is(Syntax.Did)(account),
    });

    return Layer.effect(this, this.make(host)).pipe(
      Layer.provideMerge(sessions),
    );
  };
}
