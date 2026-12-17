import { Array as Arr, Schema } from "effect";
import { Route } from "effect/ui";
import { Html } from "effect/ui/html";

export const Routes = Route.union(
  { Home: Route.make("/") },
  Route.redirect("/index.html", () => ({
    _tag: "Home",
    params: {},
    search: {},
  })),
);

const services = [
  {
    name: "AppView",
    role: "Timeline reads",
    origin: import.meta.env.VITE_APPVIEW_ORIGIN ?? "http://127.0.0.1:9004",
  },
  {
    name: "PDS A",
    role: "Account A repository",
    origin: import.meta.env.VITE_PDS_A_ORIGIN ?? "http://127.0.0.1:9001",
  },
  {
    name: "PDS B",
    role: "Account B repository",
    origin: import.meta.env.VITE_PDS_B_ORIGIN ?? "http://127.0.0.1:9002",
  },
];

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: Routes }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.main(
      h.h1.class("m-0 text-4xl tracking-tight").children("AT Protocol stack"),
      h.p
        .class("mt-3 mb-8 text-muted-foreground")
        .children(
          "Open a service’s health endpoint to check your local setup.",
        ),
      h.ul.class("m-0 grid list-none gap-3 p-0").children(
        Arr.map(services, ({ name, role, origin }) => {
          const href = new URL("/health", origin).href;

          return h.li
            .class("rounded-lg border border-border bg-card p-4")
            .children(
              h.h2.class("m-0 text-lg").children(name),
              h.p
                .class("mt-1 mb-3 text-sm text-muted-foreground")
                .children(role),
              h.a
                .attr("href", href)
                .class("text-primary underline underline-offset-4")
                .children(href),
            );
        }),
      ),
    ),
});
