import { Schema } from "effect";
import { Route } from "effect/ui";
import { Html } from "effect/ui/html";
import { Composer } from "./Composer";
import { Timeline } from "./Timeline";

export const Routes = Route.union(
  { Home: Route.make("/") },
  Route.redirect("/index.html", () => ({
    _tag: "Home",
    params: {},
    search: {},
  })),
);

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: Routes }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.main
      .class("workspace")
      .children(
        h.header
          .class("page-header")
          .children(
            h.h1("AT Protocol stack"),
            h.p(
              "Publish from either test account and follow both PDSes in one timeline.",
            ),
          ),
        h.div
          .class("columns")
          .children(
            h.section
              .class("surface")
              .attr("aria-labelledby", "composer-title")
              .children(
                h.h2.attr("id", "composer-title").children("Write a post"),
                Composer(h, {}),
              ),
            h.section
              .class("surface")
              .attr("aria-labelledby", "timeline-title")
              .children(
                h.h2.attr("id", "timeline-title").children("AppView timeline"),
                h.p
                  .class("section-description")
                  .children(
                    "Posts from both PDSes appear here as the AppView indexes them.",
                  ),
                Timeline(h, {}),
              ),
          ),
      ),
});
