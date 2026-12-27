import { Browser } from "./PreviewTransport";
import { XrpcClient } from "@effect-atproto/core";
import {
  PostTimelineReadLimit,
  type PostTimelineTrigger,
  PostTraceId,
  PostTraceObservedAt,
  PostTraceSpan,
} from "@repo/domain/PostTrace";
import { getTimeline, TimelinePost } from "@repo/domain/Timeline";
import {
  Array as Arr,
  Clock,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Ref,
  Result,
  Schema,
  Tracer,
} from "effect";
import { AsyncResult } from "effect/reactivity";
import { FetchHttpClient } from "effect/http";
import { Command, Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { browserRequest, BrowserXrpc } from "./services";
import { demoAuthors, portrait } from "./PostFlow";
import { PostActions } from "./PostActions";
import { PublishedTrace } from "./PublishedTrace";

const SpanReference = Schema.Struct({
  traceId: PostTraceId,
  spanId: Schema.String,
});

const TimelinePage = Schema.Struct({
  ...getTimeline.output.schema.fields,
  read: Schema.optionalKey(SpanReference),
});

const PostVersion = Schema.Struct({ uri: Schema.String, cid: Schema.String });

const AdoptedRead = Schema.Struct({
  read: SpanReference,
  posts: Schema.Array(PostVersion),
});

type Version = typeof PostVersion.Type;

type Receipt = typeof PublishedTrace.Type;

type Adoption = { readonly at: number; readonly posts: ReadonlyArray<Version> };

type Attempt = {
  readonly read: typeof SpanReference.Type;
  readonly trigger: PostTimelineTrigger;
  readonly finishedAt: number;
} & (
  | { readonly outcome: "error" }
  | {
      readonly outcome: "success";
      readonly posts: ReadonlyArray<Version>;
      readonly adoption?: Adoption;
    }
);

type TimelineHistory = {
  readonly attempts: ReadonlyArray<Attempt>;
  readonly pending: ReadonlyArray<Receipt>;
};

const retention = 64;

const hasVersion = (posts: ReadonlyArray<Version>, version: Version) =>
  Arr.some(posts, ({ uri, cid }) => uri === version.uri && cid === version.cid);

const linkRead = (attempt: Attempt, outcome: "match" | "miss" | "error") => ({
  span: Tracer.externalSpan(attempt.read),
  attributes: {
    "app.timeline.trigger": attempt.trigger,
    "app.timeline.outcome": outcome,
  },
});

const observationFor = (publish: Receipt, attempts: ReadonlyArray<Attempt>) => {
  for (const [index, attempt] of attempts.entries()) {
    if (
      attempt.outcome !== "success" ||
      attempt.adoption === undefined ||
      attempt.adoption.at < publish.startedAt ||
      !hasVersion(attempt.adoption.posts, publish)
    )
      continue;

    const earlier = Arr.filterMap(attempts.slice(0, index), (prior) => {
      if (prior.finishedAt < publish.startedAt) return Result.failVoid;

      if (prior.outcome === "error")
        return Result.succeed(linkRead(prior, "error"));

      return hasVersion(prior.posts, publish)
        ? Result.failVoid
        : Result.succeed(linkRead(prior, "miss"));
    });

    return Effect.void.pipe(
      Effect.withSpan(PostTraceSpan.observed, {
        parent: Tracer.externalSpan(publish),
        attributes: { [PostTraceObservedAt]: attempt.adoption.at },
        links: [
          linkRead(attempt, "match"),
          ...earlier.slice(-PostTimelineReadLimit),
        ],
      }),
    );
  }

  return undefined;
};

class TimelineHistoryStore extends Context.Service<
  TimelineHistoryStore,
  {
    readonly completed: (attempt: Attempt) => Effect.Effect<void>;
    readonly adopted: (
      reads: ReadonlyArray<typeof AdoptedRead.Type>,
    ) => Effect.Effect<void>;
    readonly published: (post: Receipt) => Effect.Effect<void>;
  }
>()("client/TimelineHistoryStore") {
  private static readonly make = Effect.gen(function* () {
    const history = yield* Ref.make<TimelineHistory>({
      attempts: [],
      pending: [],
    });

    const reconcile = (update: (current: TimelineHistory) => TimelineHistory) =>
      Ref.modify(history, (current) => {
        const { attempts, pending } = update(current);

        const [remaining, observations] = Arr.partition(pending, (publish) => {
          const observation = observationFor(publish, attempts);

          return observation === undefined
            ? Result.succeed(publish)
            : Result.fail(observation);
        });

        return [observations, { attempts, pending: remaining }] as const;
      }).pipe(
        Effect.flatMap((observations) =>
          Effect.all(observations, { discard: true }),
        ),
        Effect.uninterruptible,
      );

    return TimelineHistoryStore.of({
      completed: Effect.fn("TimelineHistoryStore.completed")(
        function* (attempt) {
          yield* Ref.update(history, ({ attempts, pending }) => ({
            attempts: Arr.append(attempts.slice(1 - retention), attempt),
            pending,
          }));
        },
      ),
      adopted: Effect.fn("TimelineHistoryStore.adopted")(function* (reads) {
        const at = Number(yield* Clock.currentTimeNanos) / 1_000_000;

        const byTrace = new Map(
          Arr.map(reads, ({ read, posts }) => [read.traceId, posts] as const),
        );

        yield* reconcile(({ attempts, pending }) => ({
          attempts: Arr.map(attempts, (attempt) => {
            const posts = byTrace.get(attempt.read.traceId);

            return attempt.outcome === "success" &&
              attempt.adoption === undefined &&
              posts !== undefined
              ? { ...attempt, adoption: { at, posts } }
              : attempt;
          }),
          pending,
        }));
      }),
      published: Effect.fn("TimelineHistoryStore.published")(function* (post) {
        yield* reconcile(({ attempts, pending }) => ({
          attempts,
          pending: Arr.append(pending.slice(1 - retention), post),
        }));
      }),
    });
  });

  static readonly layer = Layer.effect(this, this.make);
}

const readTrigger = Effect.option(Effect.currentSpan).pipe(
  Effect.map((parent): PostTimelineTrigger => {
    const trigger = Option.getOrUndefined(parent)?.attributes.get("trigger");

    if (trigger === "loadMore") return "load-older";

    if (trigger === "watch") return "initial";

    return "poll";
  }),
);

const TimelineFailure = Schema.TaggedStruct("TimelineFailure", {
  cause: Schema.String,
  message: Schema.String,
});

const traceRead = Effect.fnUntraced(function* (
  read: Effect.Effect<typeof TimelinePage.Type, typeof TimelineFailure.Type>,
) {
  const history = yield* TimelineHistoryStore;
  const trigger = yield* readTrigger;

  return yield* Effect.useSpan(
    PostTraceSpan.timeline,
    { root: true },
    (span) => {
      const reference = { traceId: span.traceId, spanId: span.spanId };

      return read.pipe(
        Effect.withParentSpan(span),
        Effect.onExit(
          Effect.fnUntraced(function* (exit) {
            const finishedAt =
              Number(yield* Clock.currentTimeNanos) / 1_000_000;

            const attempt = { read: reference, trigger, finishedAt };

            if (Exit.isSuccess(exit)) {
              const posts = Arr.map(exit.value.posts, ({ uri, cid }) => ({
                uri,
                cid,
              }));

              yield* history.completed({
                ...attempt,
                outcome: "success",
                posts,
              });
            } else if (Exit.hasFails(exit))
              yield* history.completed({ ...attempt, outcome: "error" });
          }),
        ),
        Effect.map((page) => ({ ...page, read: reference })),
      );
    },
  );
});

const viewer = import.meta.env.VITE_READ_ONLY === "1";

class ReadTimeline extends Query.InfiniteService<ReadTimeline>()(
  "client/ReadTimeline",
  {
    page: TimelinePage,
    items: (page) => page.posts,
    key: (post) => post.uri,
    cursor: Schema.String,
    next: (page) => Option.fromNullishOr(page.cursor),
    error: TimelineFailure,
    staleTime: viewer ? 0 : "1 second",
    // A refresh replaces all visible pages. Space it by the number of reads.
    refetchInterval: (result) =>
      AsyncResult.isSuccess(result) ? result.value.length * 1000 : "1 second",
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Effect.all([XrpcClient.Client, Browser]),
      ([xrpc, browser]) =>
        (_args, cursor) => {
          const tracing = import.meta.env.VITE_POST_TRACE;

          const read = xrpc
            .query(getTimeline, {
              origin: browser.appViewOrigin,
              params: Option.isSome(cursor) ? { cursor: cursor.value } : {},
            })
            .pipe(
              browserRequest({ cache: "no-store" }, tracing),
              Effect.provideService(FetchHttpClient.Fetch, browser.fetch),
              Effect.timeout("5 seconds"),
              Effect.mapError((cause) =>
                TimelineFailure.make({
                  // Retain only the failure category in serialized UI state.
                  cause: cause._tag,
                  message: "Couldn’t load the AppView timeline.",
                }),
              ),
            );

          return tracing ? traceRead(read) : read;
        },
    ),
  );
}

const dateLabel = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const Message = UiSchema.TaggedEnum({
  LoadOlder: {},
  TimelineReceived: {},
  ToggleUpdates: {},
  RecordFocus: { uri: Schema.NullOr(Schema.String) },
});

class FocusTimeline extends Command.Service<FocusTimeline>()(
  "client/FocusTimeline",
  { success: Schema.Void },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Browser,
      ({ focus }) =>
        () =>
          focus("timeline-title"),
    ),
  );
}

class AdoptTimeline extends Command.Service<AdoptTimeline>()(
  "client/AdoptTimeline",
  {
    args: { reads: Schema.Array(AdoptedRead) },
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      TimelineHistoryStore,
      (history) =>
        ({ reads }) =>
          history.adopted(reads),
    ),
  );
}

/** Supplies an accepted receipt for correlation with the browser's adopted timeline reads. */
export class RecordPublishedPost extends Command.Service<RecordPublishedPost>()(
  "client/RecordPublishedPost",
  { args: { post: PublishedTrace }, success: Schema.Void },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      TimelineHistoryStore,
      (history) =>
        ({ post }) =>
          history.published(post),
    ),
  ).pipe(Layer.provideMerge(TimelineHistoryStore.layer));
}

const TimelineComponent = Html.component({
  name: "Timeline",
  props: Schema.Struct({
    accountDid: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    snapshot: Schema.NullOr(Schema.Array(TimelinePost)),
    focused: Schema.NullOr(Schema.String),
    removed: Schema.Boolean,
  }),
  message: Message,
  queries: {
    posts: {
      query: ReadTimeline,
      // Stop polling while the snapshot is visible. An in-flight refresh can still fill the cache.
      args: ({ model }) => (model.snapshot === null ? {} : undefined),
      onChange: (result) =>
        (viewer || import.meta.env.VITE_POST_TRACE) &&
        AsyncResult.isSuccess(result) &&
        !result.waiting
          ? Message.TimelineReceived()
          : undefined,
    },
  },
});

const inspectRecord = TimelineComponent.fragment((h, post: TimelinePost) =>
  h.details.class("record").children(
    h.summary
      .class("ds-link")
      .on("focus", Message.RecordFocus({ uri: post.uri }))
      .on("blur", Message.RecordFocus({ uri: null }))
      .children("Inspect record"),
    h.dl(
      h.dt("Record address (AT URI)"),
      h.dd(h.code(post.uri)),
      h.dt("Content identifier (CID)"),
      h.dd(h.code(post.cid)),
    ),
    h.p(
      "An edit keeps the same address. Changing the record’s contents gives it a new CID.",
    ),
  ),
);

const postList = TimelineComponent.fragment(
  (h, posts: ReadonlyArray<TimelinePost>) =>
    posts.length === 0
      ? h.p.class("empty").children("No indexed posts yet.")
      : h.ol
          .class("posts")
          .attr("aria-label", "Indexed posts")
          .children(
            Arr.map(posts, (post) => {
              const author = viewer ? demoAuthors.get(post.author) : undefined;

              return h.li
                .key(post.uri)
                .children(
                  h.article
                    .attr("aria-label", (author ?? post.author) + " post")
                    .children(
                      author && portrait(h, author),
                      h.div
                        .class("post-header")
                        .children(
                          h.strong
                            .class("post-author")
                            .children(
                              author ?? post.author,
                              author &&
                                h.small(author === "Alice" ? "PDS A" : "PDS B"),
                            ),
                          h.time
                            .attr("datetime", post.createdAt)
                            .children(
                              dateLabel.format(Date.parse(post.createdAt)),
                            ),
                        ),
                      h.p.class("post-text").children(post.text),
                      viewer
                        ? inspectRecord(h, post)
                        : h.code.class("post-uri").children(post.uri),
                      h.props.accountDid === post.author &&
                        PostActions(h, { key: post.uri, props: { post } }),
                    ),
                );
            }),
          ),
);

const pagination = TimelineComponent.fragment(
  (h, { more }: Component.InfiniteData<typeof ReadTimeline>) => {
    const loading = Predicate.isTagged(more, "Loading");

    return h.div.children(
      Predicate.isTagged(more, "Failed") &&
        h.p.class("error").attr("role", "status").children(more.error.message),
      !Predicate.isTagged(more, "End") &&
        h.button
          .class("load-older ds-button ds-button-neutral")
          .attr("type", "button")
          .disabled(loading)
          .on("click", Message.LoadOlder())
          .children(loading ? "Loading…" : "Load older posts"),
    );
  },
);

export const Timeline = TimelineComponent.make({
  init: () => ({ snapshot: null, focused: null, removed: false }),
  update: {
    LoadOlder: ($) => $.set($.model).loadMore("posts"),
    ToggleUpdates: ($) => {
      if ($.model.snapshot !== null) return $.evolve({ snapshot: null });

      const data = Option.getOrUndefined(AsyncResult.value($.queries.posts));

      return data ? $.evolve({ snapshot: data.items }) : $.model;
    },
    RecordFocus: ($, { uri }) =>
      $.evolve({ focused: uri, removed: uri === null && $.model.removed }),
    TimelineReceived: ($) => {
      const result = $.queries.posts;

      if (!AsyncResult.isSuccess(result)) return $.model;

      if (viewer) {
        const { focused } = $.model;

        if (
          focused === null ||
          Arr.some(result.value.items, (item) => item.uri === focused)
        )
          return $.model;

        return $.evolve({ focused: null, removed: true }).run(
          FocusTimeline.make().pipe(Command.asNoop),
        );
      }

      const visible = new Set<string>();

      const reads = Arr.filterMap(result.value.pages, ({ posts, read }) => {
        // Infinite queries display the first version of each URI across the visible pages.
        const first = Arr.filterMap(posts, ({ uri, cid }) => {
          if (visible.has(uri)) return Result.failVoid;

          visible.add(uri);

          return Result.succeed({ uri, cid });
        });

        return read === undefined
          ? Result.failVoid
          : Result.succeed({ read, posts: first });
      });

      return $.set($.model).run(
        AdoptTimeline.make({ reads }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, { snapshot, removed }) => {
    const posts = h.queries.posts;
    const data = Option.getOrUndefined(AsyncResult.value(posts));
    const items = snapshot ?? data?.items;
    const paused = snapshot !== null;

    // Keep the same keyed rows mounted across pauses, retries and resumption.
    return h.div(
      viewer &&
        h.p.class("section-description timeline-updates").children(
          "Read-only",
          h.span.attr("aria-hidden", "true").children("·"),
          h.button
            .class("ds-link")
            .attr("type", "button")
            .disabled(items === undefined)
            .on("click", Message.ToggleUpdates())
            .children(paused ? "Resume updates" : "Pause updates"),
        ),
      viewer &&
        h.span
          .class("sr-only")
          .attr("role", "status")
          .children(
            removed ? "The focused post is no longer in the timeline." : "",
          ),
      !paused &&
        AsyncResult.isInitial(posts) &&
        h.p.class("empty").attr("role", "status").children("Loading timeline…"),
      !paused &&
        AsyncResult.isFailure(posts) &&
        h.p
          .class("error")
          .attr("role", "status")
          .children("Couldn’t load the AppView timeline. Retrying…"),
      items && postList(h, items),
      !paused && data && pagination(h, data),
    );
  },
}).pipe(
  Component.provide(
    [
      ReadTimeline.layer.pipe(Layer.provide(BrowserXrpc)),
      AdoptTimeline.layer,
      FocusTimeline.layer,
    ],
    {
      server: false,
    },
  ),
);
