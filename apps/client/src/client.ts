import { Effect, Layer, Schema } from "effect";
import { Router } from "effect/ui";
import { BrowserRouter, HtmlHydrate } from "effect/ui/html";
import { browserPostTelemetry } from "../../../infra/PostTelemetry";
import { Browser } from "./PreviewTransport";
import { App, Routes } from "./app";
import "./styles.css";

const hydrate = Layer.unwrap(
  Effect.gen(function* () {
    const browser = yield* Browser;
    const root = browser.document.getElementById("app");
    const state = browser.document.getElementById("state");

    if (!root || !state?.textContent) return Layer.empty;

    const hydration = yield* Schema.decodeEffect(
      Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
    )(state.textContent);

    return HtmlHydrate.hydrate(App, Router.props(Routes), root, hydration).pipe(
      Layer.provide(
        BrowserRouter.layer({ routes: Routes, base: import.meta.env.BASE_URL }),
      ),
      Layer.provide(
        import.meta.env.VITE_POST_TRACE
          ? browserPostTelemetry(browser.origin)
          : Layer.empty,
      ),
    );
  }),
);

const launch = hydrate.pipe(
  Layer.provide(Browser.layer(window)),
  Layer.launch,
  Effect.tapError(Effect.logError),
);

Effect.runFork(launch);
