import { Browser } from "./PreviewTransport";
import { PostTraceId } from "@repo/domain/PostTrace";
import { Array as Arr, Effect, Schema } from "effect";
import { Command, Component, Route, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { PostFlow } from "./PostFlow";
import { Composer } from "./Composer";
import { RecordPublishedPost, Timeline } from "./Timeline";
import { BrowserLogin } from "./BrowserLogin";
import { Activity } from "./Activity";
import { RecentPostTrace } from "./PublishedTrace";

const indexRedirect: Route.Redirect = Route.redirect("/index.html", () =>
  Routes.Home(),
);

export const Routes = Route.union({ Home: Route.make("/") }, indexRedirect);

const viewer = import.meta.env.VITE_READ_ONLY === "1";

const Message = UiSchema.TaggedEnum({
  ChangedAccount: { did: Schema.NullOr(Schema.String) },
  TracedPost: { trace: RecentPostTrace },
  SelectedTrace: { traceId: PostTraceId },
  InspectTrace: { traceId: PostTraceId },
});

class FocusActivity extends Command.Service<FocusActivity>()(
  "client/FocusActivity",
  {
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Browser,
      ({ focus }) =>
        () =>
          focus("activity-title"),
    ),
  );
}

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: Routes }),
  model: Schema.Struct({
    accountDid: Schema.NullOr(Schema.String),
    recent: Schema.Array(RecentPostTrace),
    selectedTrace: Schema.NullOr(PostTraceId),
  }),
  message: Message,
})
  .make({
    init: () => ({ accountDid: null, recent: [], selectedTrace: null }),
    update: {
      ChangedAccount: ($, { did }) => $.evolve({ accountDid: did }),
      TracedPost: ($, { trace }) => {
        const recent = $.evolve({
          recent: Arr.take(Arr.prepend($.model.recent, trace), 6),
        });

        return trace.status === "accepted"
          ? recent.run(
              RecordPublishedPost.make({ post: trace }).pipe(Command.asNoop),
            )
          : recent;
      },
      SelectedTrace: ($, { traceId }) => $.evolve({ selectedTrace: traceId }),
      InspectTrace: ($, { traceId }) =>
        $.evolve({ selectedTrace: traceId }).run(
          FocusActivity.make().pipe(Command.asNoop),
        ),
    },
    view: (h, model) =>
      h.main
        .class(viewer ? "workspace viewer ds-focus" : "workspace ds-focus")
        .children(
          viewer
            ? PostFlow(h, {})
            : h.header
                .class("page-header")
                .children(
                  h.h1
                    .class("ds-heading")
                    .children(
                      "Effect ",
                      h.span.class("ds-mark").children("×"),
                      " AT Protocol",
                    ),
                  h.p(
                    "Publish from either test account and follow both PDSes in one timeline.",
                  ),
                ),
          h.div.class(viewer ? "demo-stream" : "columns").children(
            !viewer &&
              h.section
                .class("surface ds-panel")
                .attr("aria-labelledby", "composer-title")
                .children(
                  h.h2.attr("id", "composer-title").children("Write a post"),
                  Composer(h, {
                    onEmit: {
                      ChangedAccount: ({ did }) =>
                        Message.ChangedAccount({ did }),
                      TracedPost: ({ trace }) => Message.TracedPost({ trace }),
                      InspectTrace: ({ traceId }) =>
                        Message.InspectTrace({ traceId }),
                    },
                  }),
                ),
            h.div.class("workspace-stream").children(
              import.meta.env.VITE_POST_TRACE &&
                Activity(h, {
                  props: {
                    recent: model.recent,
                    selected: model.selectedTrace,
                  },
                  onEmit: {
                    Selected: ({ traceId }) =>
                      Message.SelectedTrace({ traceId }),
                  },
                }),
              h.section
                .class("surface ds-panel")
                .attr("aria-labelledby", "timeline-title")
                .children(
                  h.h2
                    .attrs({ id: "timeline-title", tabindex: "-1" })
                    .children("AppView timeline"),
                  !viewer &&
                    h.p
                      .class("section-description")
                      .children(
                        "Posts from both PDSes appear here as the AppView indexes them.",
                      ),
                  Timeline(h, {
                    props: { accountDid: model.accountDid },
                  }),
                ),
            ),
          ),
        ),
  })
  .pipe(
    Component.provide(
      [
        viewer ? BrowserLogin.readOnly : BrowserLogin.layer,
        FocusActivity.layer,
        RecordPublishedPost.layer,
      ],
      {
        server: false,
      },
    ),
  );
