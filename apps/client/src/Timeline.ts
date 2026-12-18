import { XrpcClient } from "effect-atproto";
import { getTimeline, TimelinePost } from "@repo/domain/Timeline";
import { Array as Arr, Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { FetchHttpClient } from "effect/http";
import { Component, Query } from "effect/ui";
import { Html } from "effect/ui/html";
import { appViewOrigin, browserRequest, BrowserXrpc } from "./services";
import { previewFetch } from "./PreviewTransport";

class ReadTimeline extends Query.Service<ReadTimeline>()(
  "client/ReadTimeline",
  {
    success: Schema.Array(TimelinePost),
    error: Schema.String,
    staleTime: "1 second",
    refetchInterval: "1 second",
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      XrpcClient,
      (xrpc) => () =>
        xrpc.query(getTimeline, { origin: appViewOrigin, params: {} }).pipe(
          browserRequest({ cache: "no-store" }),
          Effect.provideService(FetchHttpClient.Fetch, previewFetch),
          Effect.timeout("5 seconds"),
          Effect.map(({ posts }) => posts),
          Effect.mapError(
            () => "Couldn’t load the AppView timeline. Retrying…",
          ),
        ),
    ),
  );
}

const dateLabel = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const TimelineComponent = Html.component({
  name: "Timeline",
  model: Schema.Null,
  message: Schema.Never,
  queries: { posts: { query: ReadTimeline, args: () => ({}) } },
});

const postList = TimelineComponent.fragment(
  (h, posts: ReadonlyArray<TimelinePost>) =>
    posts.length === 0
      ? h.p.class("empty").children("No indexed posts yet.")
      : h.ol
          .class("posts")
          .attr("aria-label", "Indexed posts")
          .children(
            Arr.map(posts, (post) => {
              return h.li
                .key(post.uri)
                .children(
                  h.article
                    .attr("aria-label", post.author + " post")
                    .children(
                      h.div
                        .class("post-header")
                        .children(
                          h.strong.class("post-author").children(post.author),
                          h.time
                            .attr("datetime", post.createdAt)
                            .children(
                              dateLabel.format(Date.parse(post.createdAt)),
                            ),
                        ),
                      h.p.class("post-text").children(post.text),
                      h.code.class("post-uri").children(post.uri),
                    ),
                );
            }),
          ),
);

export const Timeline = TimelineComponent.make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AsyncResult.match(h.queries.posts, {
      onInitial: () =>
        h.p.class("empty").attr("role", "status").children("Loading timeline…"),
      onSuccess: ({ value }) => postList(h, value),
      onFailure: ({ previousSuccess }) =>
        h.div(
          h.p
            .class("error")
            .attr("role", "status")
            .children("Couldn’t load the AppView timeline. Retrying…"),
          Option.match(previousSuccess, {
            onNone: () => null,
            onSome: ({ value }) => postList(h, value),
          }),
        ),
    }),
}).pipe(
  Component.provide(ReadTimeline.layer.pipe(Layer.provide(BrowserXrpc)), {
    server: false,
  }),
);
