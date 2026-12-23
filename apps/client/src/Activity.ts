import { Browser } from "./PreviewTransport";
import {
  PostTrace,
  PostTraceAction,
  PostTraceId,
  PostTraceSpan,
} from "@repo/domain/PostTrace";
import {
  Array as Arr,
  DateTime,
  Effect,
  Layer,
  Option,
  Record as Rec,
  Result as Outcome,
  Schema,
  String as Text,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { postTraceTiming } from "./PostCriticalPath";
import { RecentPostTrace } from "./PublishedTrace";

const Result = Schema.Struct({
  trace: PostTrace,
  expired: Schema.Boolean,
  settled: Schema.Boolean,
});

const TraceReadError = Schema.Struct({ expired: Schema.Boolean });
const decodeTrace = HttpClientResponse.schemaBodyJson(PostTrace);

class ReadPostTrace extends Query.Service<ReadPostTrace>()(
  "client/ReadPostTrace",
  {
    args: { ...PostTraceAction.fields, failed: Schema.Boolean },
    success: Result,
    error: TraceReadError,
    staleTime: "1 second",
    refetchInterval: (result) => {
      if (AsyncResult.isSuccess(result))
        return !result.value.expired && !result.value.settled
          ? "1 second"
          : undefined;

      return Option.getOrUndefined(AsyncResult.error(result))?.expired === false
        ? "1 second"
        : undefined;
    },
  },
) {
  static readonly layer = this.toLayer(({ traceId, startedAt, failed }) =>
    Effect.gen(function* () {
      const { origin } = yield* Browser;
      const now = yield* DateTime.now;
      const expired = DateTime.toEpochMillis(now) - startedAt > 30_000;

      return yield* HttpClient.get(
        origin + "/__telemetry/post/" + traceId,
      ).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(decodeTrace),
        Effect.withTracerEnabled(false),
        Effect.timeout("5 seconds"),
        Effect.map((trace) => ({
          trace,
          expired,
          settled: !failed && postTraceTiming(trace, traceId).complete,
        })),
        Effect.mapError(() => ({ expired })),
      );
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
}

const serviceLabels = {
  browser: "Browser",
  "pds-a": "PDS A",
  "pds-b": "PDS B",
  relay: "Relay",
  appview: "AppView",
} as const;

const elapsed = (value: number) => {
  if (value === 0) return "0 ms";

  if (Math.abs(value) >= 1000) return (value / 1000).toFixed(2) + " s";

  if (Math.abs(value) < 1) return (value * 1000).toFixed(0) + " µs";

  return value.toFixed(Math.abs(value) < 10 ? 1 : 0) + " ms";
};

type Span = PostTrace["spans"][number];

type TraceTiming = ReturnType<typeof postTraceTiming>;

const afterAction = (span: Span) => span.startMs + span.durationMs;

const spanKey = (span: Span) => span.traceId + "/" + span.id;

const parentKey = (span: Span) =>
  span.traceId + "/" + (span.parentSpanId ?? "");

const isNonceChallenge = (span: Span) =>
  span.attributes?.["atproto.auth.challenge"] === "nonce_required";

const isSpanError = (span: Span) =>
  span.status === "error" && !isNonceChallenge(span);

const TraceService = PostTrace.fields.spans.value.fields.service;
const isTraceService = Schema.is(TraceService);

const SpanFilters = Schema.Struct({
  search: Schema.String,
  service: Schema.Union([Schema.Literal(""), TraceService]),
  errorsOnly: Schema.Boolean,
});

type SpanFilters = typeof SpanFilters.Type;

const noFilters = {
  search: "",
  service: "",
  errorsOnly: false,
} satisfies SpanFilters;

const matchesSearch = (span: Span, query: string) =>
  query === "" ||
  Arr.some(
    [
      span.name,
      span.service,
      serviceLabels[span.service],
      span.kind ?? "",
      span.status ?? "",
      span.id,
      span.traceId,
      ...Arr.flatten(Rec.toEntries(span.attributes ?? {})),
    ],
    (field) => Text.includes(Text.toLowerCase(field), query),
  );

const filterSpans = (
  spans: ReadonlyArray<Span>,
  { search, service, errorsOnly }: SpanFilters,
) => {
  const query = Text.toLowerCase(Text.trim(search));

  if (query === "" && service === "" && !errorsOnly) return undefined;

  const matches = Arr.filter(
    spans,
    (span) =>
      (service === "" || span.service === service) &&
      (!errorsOnly || isSpanError(span)) &&
      matchesSearch(span, query),
  );

  const matching = new Set(Arr.map(matches, spanKey));
  const visible = new Set(matching);

  const byKey = new Map(
    Arr.map(spans, (span) => [spanKey(span), span] as const),
  );

  Arr.forEach(matches, (match) => {
    let key = parentKey(match);
    let parent = byKey.get(key);

    while (parent !== undefined && !visible.has(key)) {
      visible.add(key);
      key = parentKey(parent);
      parent = byKey.get(key);
    }
  });

  return { matching, visible };
};

const spanRows = (spans: ReadonlyArray<Span>) => {
  const children = Arr.groupBy(spans, parentKey);
  const keys = new Set(Arr.map(spans, spanKey));
  const visited = new Set<string>();
  const rows: Array<{ span: Span; depth: number }> = [];

  const visit = (span: Span, depth: number) => {
    const key = spanKey(span);

    if (visited.has(key)) return;

    visited.add(key);
    rows.push({ span, depth });

    for (const child of children[key] ?? []) visit(child, depth + 1);
  };

  for (const span of spans) {
    if (!keys.has(parentKey(span))) visit(span, 0);
  }

  for (const span of spans) visit(span, 0);

  return rows;
};

const Message = UiSchema.TaggedEnum({ Select: { traceId: PostTraceId } });
const Events = UiSchema.TaggedEnum({ Selected: { traceId: PostTraceId } });

const time = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

const selectedTrace = (
  recent: ReadonlyArray<typeof RecentPostTrace.Type>,
  selected: typeof ActivityProps.Type.selected,
) =>
  Option.getOrUndefined(
    Arr.findFirst(recent, (trace) => trace.traceId === selected),
  ) ?? recent[0];

const ActivityProps = Schema.Struct({
  recent: Schema.Array(RecentPostTrace),
  selected: Schema.NullOr(PostTraceId),
});

const ActivityComponent = Html.component({
  name: "Activity",
  props: ActivityProps,
  model: Schema.Null,
  message: Message,
  events: Events,
  queries: {
    post: {
      query: ReadPostTrace,
      args: ({ props }) => {
        const trace = selectedTrace(props.recent, props.selected);

        return trace === undefined
          ? undefined
          : {
              traceId: trace.traceId,
              startedAt: trace.startedAt,
              failed: trace.status === "failed",
            };
      },
    },
  },
});

const checkpoints = ActivityComponent.fragment(
  (
    h,
    {
      timing: timingOption,
      expired,
      clockConflict,
    }: {
      timing: Option.Option<TraceTiming>;
      expired: boolean;
      clockConflict: boolean;
    },
  ) => {
    const timing = Option.getOrUndefined(timingOption);
    const pending = expired ? "Unavailable" : "Pending";

    const accepted =
      timing?.accepted === undefined ? "Confirmed" : elapsed(timing.accepted);

    const indexed =
      timing?.indexed === undefined ? pending : elapsed(timing.indexed);

    const visible =
      timing?.visible === undefined ? pending : elapsed(timing.visible);

    return h.dl
      .class("trace-checkpoints")
      .attr("aria-label", "Publish checkpoints")
      .children(
        Arr.map(
          [
            ["Accepted", accepted],
            [
              "Indexed",
              clockConflict && timing?.indexed !== undefined
                ? "Recorded"
                : indexed,
            ],
            ["Visible", visible],
          ] as const,
          ([label, value]) =>
            h.div.key(label).children(h.dt(label), h.dd(value)),
        ),
      );
  },
);

const SpanSelection = Schema.Struct({
  traceId: PostTraceId,
  spanId: Schema.String,
});

const WaterfallMessage = UiSchema.TaggedEnum({
  Zoom: { linked: Schema.Boolean },
  SearchSpans: { search: SpanFilters.fields.search },
  FilterService: { service: SpanFilters.fields.service },
  ToggleErrors: {},
  ClearFilters: {},
  Inspect: SpanSelection.fields,
  InspectParent: SpanSelection.fields,
  CloseInspector: {},
});

const spanButtonId = ({ traceId, spanId }: typeof SpanSelection.Type) =>
  "trace-span-" + traceId + "-" + spanId;

class FocusWaterfallControl extends Command.Service<FocusWaterfallControl>()(
  "client/FocusWaterfallControl",
  { args: { id: Schema.String }, success: Schema.Void },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Browser,
      ({ focus }) =>
        ({ id }) =>
          focus(id),
    ),
  );
}

class RevealWaterfallStart extends Command.Service<RevealWaterfallStart>()(
  "client/RevealWaterfallStart",
  { success: Schema.Void },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Browser,
      ({ document }) =>
        () =>
          Effect.sync(() => {
            const waterfall = document.getElementById("trace-waterfall");

            if (waterfall && waterfall.getBoundingClientRect().top < 0)
              waterfall.scrollIntoView({ block: "start" });
          }),
    ),
  );
}

const WaterfallModel = Schema.Struct({
  linked: Schema.Boolean,
  selected: Schema.NullOr(SpanSelection),
  filters: SpanFilters,
});

const WaterfallComponent = Html.component({
  name: "TraceWaterfall",
  props: Schema.Struct({ trace: PostTrace, expired: Schema.Boolean }),
  model: WaterfallModel,
  message: WaterfallMessage,
});

const filterControls = WaterfallComponent.fragment(
  (
    h,
    {
      filters,
      spans,
      result,
    }: {
      filters: SpanFilters;
      spans: ReadonlyArray<Span>;
      result: ReturnType<typeof filterSpans>;
    },
  ) => {
    const services = new Set(Arr.map(spans, (span) => span.service));
    const matches = result?.matching.size ?? 0;
    const ancestors = (result?.visible.size ?? 0) - matches;

    return h.div
      .class("trace-filters")
      .attr("role", "group")
      .attr("aria-label", "Span filters")
      .children(
        h.div.class("trace-filter-search").children(
          h.label.attr("for", "trace-span-search").children("Search spans"),
          h.input
            .class("ds-input")
            .attrs({
              id: "trace-span-search",
              type: "search",
              placeholder: "Name or attribute",
            })
            .value(filters.search)
            .on("input", ({ value }) =>
              WaterfallMessage.SearchSpans({ search: value }),
            ),
        ),
        h.div.class("trace-filter-service").children(
          h.label.attr("for", "trace-filter-service").children("Service"),
          h.select
            .class("ds-input")
            .attr("id", "trace-filter-service")
            .value(filters.service)
            .on("change", ({ value }) =>
              WaterfallMessage.FilterService({
                service: isTraceService(value) ? value : "",
              }),
            )
            .children(
              h.option.attr("value", "").children("All services"),
              Arr.map(
                Rec.toEntries(serviceLabels),
                ([service, label]) =>
                  services.has(service) &&
                  h.option.key(service).attr("value", service).children(label),
              ),
            ),
        ),
        h.button
          .class("trace-filter-errors ds-button ds-button-neutral")
          .attrs({
            type: "button",
            "aria-pressed": filters.errorsOnly ? "true" : "false",
          })
          .on("click", WaterfallMessage.ToggleErrors())
          .children("Errors only"),
        h.div
          .class("trace-filter-summary")
          .children(
            h.span
              .attr("role", "status")
              .children(
                result !== undefined &&
                  (matches === 1 ? "1 match" : matches + " matches"),
                ancestors > 0 &&
                  " · " +
                    ancestors +
                    (ancestors === 1 ? " ancestor" : " ancestors"),
              ),
            result !== undefined &&
              h.button
                .class("ds-link")
                .attrs({ type: "button" })
                .on("click", WaterfallMessage.ClearFilters())
                .children("Clear filters"),
          ),
      );
  },
);

const spanInspector = WaterfallComponent.fragment(
  (
    h,
    {
      span,
      parent,
      layout,
    }: { span: Span; parent: Option.Option<Span>; layout: "inline" | "side" },
  ) =>
    h.section
      .class("trace-inspector trace-inspector-" + layout)
      .attr("aria-label", "Span inspector")
      .children(
        h.div
          .class("trace-inspector-header")
          .children(
            h.h3("Span inspector"),
            h.button
              .class("ds-link")
              .attrs({ type: "button", "aria-label": "Close span inspector" })
              .on("click", WaterfallMessage.CloseInspector())
              .children("Close"),
          ),
        h.div.class("trace-inspector-content").children(
          h.p.class("trace-inspector-operation").children(h.code(span.name)),
          h.p
            .class("trace-span-service")
            .children(
              serviceLabels[span.service],
              " · ",
              elapsed(span.durationMs),
            ),
          Option.isSome(parent) &&
            h.button
              .class("trace-parent-link ds-link")
              .attrs({ type: "button" })
              .on(
                "click",
                WaterfallMessage.InspectParent({
                  traceId: parent.value.traceId,
                  spanId: parent.value.id,
                }),
              )
              .children("Inspect parent span"),
          h.dl.class("trace-span-details").children(
            Arr.map(
              [
                ["Start from publish", Number(span.startMs.toFixed(3)) + " ms"],
                ["Kind", span.kind],
                ["Status", span.status === "unset" ? undefined : span.status],
                ...Rec.toEntries(span.attributes ?? {}),
                ["Status", span.status === "unset" ? span.status : undefined],
                ["Span ID", span.id],
                ["Parent span ID", span.parentSpanId],
                ["Trace ID", span.traceId],
              ] as const,
              ([key, value]) =>
                value !== undefined &&
                h.div
                  .class("trace-attribute")
                  .key(key)
                  .children(h.dt(key), h.dd(h.code(value))),
            ),
          ),
        ),
      ),
);

function waterfallState(trace: PostTrace, model: typeof WaterfallModel.Type) {
  const { spans, timelineTraceId, timelineReads } = trace;

  const [publish, timeline] = Arr.partition(spans, (span) =>
    span.traceId === timelineTraceId
      ? Outcome.fail(span)
      : Outcome.succeed(span),
  );

  const read = Arr.findFirst(
    timeline,
    (span) => span.name === PostTraceSpan.timeline,
  );

  const attempt = timelineReads?.[0];
  const earlierReads = Arr.drop(timelineReads ?? [], 1);

  const misses = Arr.filter(
    earlierReads,
    ({ outcome }) => outcome === "miss",
  ).length;

  const errors = Arr.filter(
    earlierReads,
    ({ outcome }) => outcome === "error",
  ).length;

  const linked = model.linked && Option.isSome(read);
  const scoped = linked ? timeline : spans;
  const filter = filterSpans(scoped, model.filters);

  const shows = (span: Span) =>
    filter === undefined || filter.visible.has(spanKey(span));

  const selected = Option.getOrUndefined(
    Arr.findFirst(
      scoped,
      (span) =>
        shows(span) &&
        span.traceId === model.selected?.traceId &&
        span.id === model.selected.spanId,
    ),
  );

  const parent =
    selected?.parentSpanId === undefined
      ? Option.none<Span>()
      : Arr.findFirst(
          scoped,
          (span) => shows(span) && spanKey(span) === parentKey(selected),
        );

  const start = Arr.reduce(scoped, linked ? Infinity : 0, (min, span) =>
    Math.min(min, span.startMs),
  );

  const end = Arr.reduce(scoped, start, (max, span) =>
    Math.max(max, afterAction(span)),
  );

  const range = Math.max(end - start, 0.001);
  const tickPrecision = Math.max(0, Math.ceil(-Math.log10(range / 2)) + 1);

  const axisTime = (value: number) =>
    linked ? value.toFixed(tickPrecision) + " ms" : elapsed(value);

  return {
    publish,
    timeline,
    read,
    attempt,
    misses,
    errors,
    linked,
    scoped,
    filter,
    shows,
    selected,
    parent,
    start,
    range,
    axisTime,
  };
}

type WaterfallState = ReturnType<typeof waterfallState>;

const timeRuler = WaterfallComponent.fragment(
  (h, { linked, read, axisTime, start, range }: WaterfallState) =>
    h.div
      .class("trace-ruler")
      .attr("role", "group")
      .attr("aria-label", "Time ruler")
      .children(
        h.div.class("trace-ruler-toolbar").children(
          h.span
            .attr("role", "status")
            .children(
              linked
                ? "Linked read · elapsed from publish"
                : "Elapsed from publish",
            ),
          Option.isSome(read) &&
            h.button
              .key("timeline-zoom")
              .class("ds-button ds-button-neutral")
              .attrs({ type: "button" })
              .on("click", WaterfallMessage.Zoom({ linked: !linked }))
              .children(linked ? "Reset zoom" : "Zoom to timeline read"),
        ),
        h.div
          .class("trace-axis")
          .children(
            h.span(axisTime(start)),
            h.span(axisTime(start + range / 2)),
            h.span(axisTime(start + range)),
          ),
      ),
);

const waterfallRows = WaterfallComponent.fragment(
  (
    h,
    { branch, state }: { branch: ReadonlyArray<Span>; state: WaterfallState },
  ) => {
    const { shows, selected, parent, filter, start, range, axisTime } = state;

    return h.ul.class("trace-rows").children(
      Arr.map(
        Arr.filter(spanRows(branch), ({ span }) => shows(span)),
        ({ span, depth }) => {
          const reference = { traceId: span.traceId, spanId: span.id };
          const isSelected = span === selected;

          const key = spanKey(span);

          const filterResult =
            filter && (filter.matching.has(key) ? "match" : "ancestor");

          return h.li
            .key(key)
            .attr("data-depth", String(depth))
            .attr("data-filter-result", filterResult ?? "")
            .children(
              h.button
                .class("trace-row")
                .attrs({
                  type: "button",
                  id: spanButtonId(reference),
                  "aria-pressed": isSelected ? "true" : "false",
                })
                .on("click", WaterfallMessage.Inspect(reference))
                .children(
                  h.span
                    .class("trace-operation")
                    .attr("style", "--span-depth:" + Math.min(depth, 5))
                    .children(
                      h.span
                        .class("trace-span-service")
                        .children(
                          serviceLabels[span.service],
                          filterResult === "ancestor" &&
                            h.span.class("trace-ancestor").children("Ancestor"),
                          isNonceChallenge(span) &&
                            h.span
                              .class("trace-ancestor")
                              .children("Nonce challenge"),
                          isSpanError(span) &&
                            h.span.class("trace-span-error").children("Error"),
                        ),
                      h.code.class("trace-span-name").children(span.name),
                    ),
                  h.span
                    .class("trace-track")
                    .attr("aria-hidden", "true")
                    .children(
                      h.span
                        .class("trace-bar")
                        .attr(
                          "style",
                          "left:min(" +
                            ((span.startMs - start) * 100) / range +
                            "%, calc(100% - 2px));width:" +
                            (Math.max(0, span.durationMs) * 100) / range +
                            "%",
                        ),
                    ),
                  h.span
                    .class("trace-duration")
                    .children(
                      h.strong(elapsed(span.durationMs)),
                      h.span("Starts at " + axisTime(span.startMs)),
                    ),
                ),
              isSelected &&
                spanInspector(h, { span, parent, layout: "inline" }),
            );
        },
      ),
    );
  },
);

const timelineBranch = WaterfallComponent.fragment(
  (h, state: WaterfallState) => {
    const { trace, expired } = h.props;
    const { timeline, filter, shows, attempt, misses, errors } = state;

    return (
      trace.timelineTraceId !== undefined &&
      (filter === undefined || Arr.some(timeline, shows)) &&
      h.section
        .class("trace-branch")
        .children(
          h.h3("Linked timeline read"),
          attempt?.trigger === "load-older" &&
            h.p
              .class("trace-read-note")
              .children("Matched while loading older posts."),
          attempt?.trigger === "initial" &&
            h.p
              .class("trace-read-note")
              .children("Matched on the initial timeline read."),
          (misses > 0 || errors > 0) &&
            h.p
              .class("trace-read-note")
              .children(
                "Earlier reads recorded · ",
                misses > 0 && misses + (misses === 1 ? " miss" : " misses"),
                misses > 0 && errors > 0 && " · ",
                errors > 0 && errors + (errors === 1 ? " error" : " errors"),
              ),
          Arr.isReadonlyArrayNonEmpty(timeline)
            ? waterfallRows(h, { branch: timeline, state })
            : h.p
                .class("trace-read-note")
                .children(
                  expired
                    ? "Timeline read spans unavailable"
                    : "Waiting for timeline read spans…",
                ),
        )
    );
  },
);

const TraceWaterfall = WaterfallComponent.make({
  init: () => ({ linked: false, selected: null, filters: noFilters }),
  update: {
    Zoom: ($, { linked }) => {
      const { service } = $.model.filters;
      const { spans, timelineTraceId } = $.props.trace;

      const keepService =
        service === "" ||
        !linked ||
        Arr.some(
          spans,
          (span) =>
            span.traceId === timelineTraceId && span.service === service,
        );

      return $.evolve({
        linked,
        filters: keepService
          ? $.model.filters
          : { ...$.model.filters, service: "" },
        selected:
          linked && $.model.selected?.traceId !== $.props.trace.timelineTraceId
            ? null
            : $.model.selected,
      }).run(RevealWaterfallStart.make().pipe(Command.asNoop));
    },
    SearchSpans: ($, { search }) =>
      $.evolve({ filters: { ...$.model.filters, search } }),
    FilterService: ($, { service }) =>
      $.evolve({ filters: { ...$.model.filters, service } }),
    ToggleErrors: ($) =>
      $.evolve({
        filters: {
          ...$.model.filters,
          errorsOnly: !$.model.filters.errorsOnly,
        },
      }),
    ClearFilters: ($) =>
      $.evolve({ filters: noFilters }).run(
        FocusWaterfallControl.make({ id: "trace-span-search" }).pipe(
          Command.asNoop,
        ),
      ),
    Inspect: ($, span) =>
      $.evolve({
        selected: { traceId: span.traceId, spanId: span.spanId },
      }),
    InspectParent: ($, span) =>
      $.evolve({ selected: span }).run(
        FocusWaterfallControl.make({ id: spanButtonId(span) }).pipe(
          Command.asNoop,
        ),
      ),
    CloseInspector: ($) =>
      $.model.selected === null
        ? $.model
        : $.evolve({ selected: null }).run(
            FocusWaterfallControl.make({
              id: spanButtonId($.model.selected),
            }).pipe(Command.asNoop),
          ),
  },
  view: (h, model) => {
    const state = waterfallState(h.props.trace, model);

    const { publish, linked, scoped, filter, shows, selected, parent } = state;

    return h.div
      .class("trace-layout")
      .attr("data-inspecting", selected !== undefined ? "true" : "false")
      .children(
        h.div
          .class("trace-waterfall")
          .attr("id", "trace-waterfall")
          .children(
            filterControls(h, {
              filters: model.filters,
              spans: scoped,
              result: filter,
            }),
            timeRuler(h, state),
            filter?.matching.size === 0 &&
              h.p
                .class("trace-filter-empty")
                .children(
                  linked
                    ? "No spans in the linked read match these filters."
                    : "No spans match these filters.",
                ),
            !linked &&
              (filter === undefined || Arr.some(publish, shows)) &&
              h.section
                .class("trace-branch")
                .children(
                  h.h3("Publish trace"),
                  waterfallRows(h, { branch: publish, state }),
                ),
            timelineBranch(h, state),
          ),
        selected !== undefined &&
          spanInspector(h, { span: selected, parent, layout: "side" }),
      );
  },
}).pipe(
  Component.provide([FocusWaterfallControl.layer, RevealWaterfallStart.layer], {
    server: false,
  }),
);

const criticalPath = ActivityComponent.fragment(
  (h, { path, awaiting }: { path: TraceTiming["path"]; awaiting: boolean }) =>
    h.details.class("trace-disclosure trace-critical").children(
      h.summary("Critical path"),
      path === undefined
        ? h.p
            .class("trace-critical-note")
            .attr("role", "status")
            .children(
              awaiting
                ? "Waiting for the commit, index, and matching read spans."
                : "A complete timing path is unavailable.",
            )
        : h.div.class("trace-critical-content").children(
            h.div
              .class("trace-critical-chart")
              .attr("aria-hidden", "true")
              .children(
                h.div.class("trace-critical-rail").children(
                  Arr.map(path.steps, (step) =>
                    h.span
                      .key(step.label)
                      .attr("data-interval", step.kind)
                      .attr(
                        "style",
                        "width:" +
                          (step.durationMs / path.durationMs) * 100 +
                          "%",
                      ),
                  ),
                ),
                h.div
                  .class("trace-critical-axis")
                  .children(h.span("Publish"), h.span("Visible")),
              ),
            h.ol
              .class("trace-critical-steps")
              .attr("role", "list")
              .attr("aria-label", "Critical path intervals")
              .children(
                Arr.map(path.steps, (step) =>
                  h.li
                    .key(step.label)
                    .attr("data-interval", step.kind)
                    .children(
                      h.span
                        .class("trace-critical-key")
                        .attr("aria-hidden", "true"),
                      h.span(step.label),
                      h.span
                        .class("trace-critical-duration")
                        .children(elapsed(step.durationMs)),
                    ),
                ),
              ),
            path.pollOverlapped &&
              h.p
                .class("trace-critical-note")
                .children(
                  "The matching read started during indexing. Its interval begins when the post was ready.",
                ),
          ),
    ),
);

const traceOverview = ActivityComponent.fragment(
  (
    h,
    {
      status,
      failed,
      path,
      unavailable,
      expired,
      alignment,
    }: {
      status: string;
      failed: boolean;
      path: TraceTiming["path"];
      unavailable: boolean;
      expired: boolean;
      alignment: PostTrace["clockAlignment"];
    },
  ) => {
    return h.div
      .class("trace-overview")
      .attr("role", "status")
      .children(
        h.p.class("trace-status").children(status),
        !failed &&
          path !== undefined &&
          h.p
            .class("trace-delay")
            .children(
              h.strong(path.largest.label),
              h.span(
                elapsed(path.largest.durationMs) +
                  " · " +
                  Math.round(
                    (path.largest.durationMs / path.durationMs) * 100,
                  ) +
                  "% of time to visibility",
              ),
            ),
        unavailable &&
          h.p
            .class("trace-timing-note")
            .children(
              expired
                ? "Trace reader unavailable."
                : "Trace reader unavailable. Retrying…",
            ),
        alignment === "inconsistent" &&
          h.p
            .class("trace-timing-note")
            .children(
              "Browser and server timings disagree. Cross-service timing is unavailable.",
            ),
        alignment === "estimated" &&
          h.p
            .class("trace-timing-note")
            .children("Cross-service timings use an estimated clock offset."),
      );
  },
);

const traceDetail = ActivityComponent.fragment(
  (h, recent: typeof RecentPostTrace.Type) => {
    const { traceId } = recent;
    const result = h.queries.post;
    const response = AsyncResult.value(result);
    const value = Option.getOrUndefined(response);
    const failure = Option.getOrUndefined(AsyncResult.error(result));
    const expired = failure?.expired ?? value?.expired ?? false;
    const trace = value?.trace;

    const timing = Option.map(response, (data) =>
      postTraceTiming(data.trace, traceId),
    );

    const summary = Option.getOrUndefined(timing);

    const failed = recent.status === "failed";
    const awaiting = !expired && !value?.settled;
    const path = summary?.path;

    let status = "Collecting visibility timing…";

    if (failed) status = "Create post failed";
    else if (summary?.visible !== undefined)
      status = elapsed(summary.visible) + " to visibility";
    else if (expired) status = "Time to visibility unavailable";

    return h.div
      .class("trace-view")
      .key(traceId)
      .children(
        traceOverview(h, {
          status,
          failed,
          path,
          unavailable: failure !== undefined,
          expired,
          alignment:
            trace?.clockAlignment ??
            (trace?.clockAdjusted ? "estimated" : undefined),
        }),
        !failed &&
          checkpoints(h, {
            timing,
            expired,
            clockConflict: trace?.clockAlignment === "inconsistent",
          }),
        h.details
          .class("trace-disclosure")
          .children(
            h.summary("Inspect spans"),
            !failed && criticalPath(h, { path, awaiting }),
            trace !== undefined && Arr.isReadonlyArrayNonEmpty(trace.spans)
              ? TraceWaterfall(h, { key: traceId, props: { trace, expired } })
              : h.p
                  .class("trace-read-note")
                  .children(
                    expired
                      ? "No spans collected."
                      : "Collecting OpenTelemetry spans…",
                  ),
            h.p.class("trace-id").children("Trace ID", h.code(traceId)),
          ),
      );
  },
);

/**
 * Displays the journey and collected spans for recent Create post actions.
 */
export const Activity = ActivityComponent.make({
  init: () => null,
  update: {
    Select: ($, { traceId }) => $.set(null).emit(Events.Selected({ traceId })),
  },
  view: (h) => {
    const { recent, selected } = h.props;
    const trace = selectedTrace(recent, selected);

    return h.section
      .class("surface activity ds-panel")
      .attr("aria-labelledby", "activity-title")
      .children(
        h.h2
          .attrs({ id: "activity-title", tabindex: "-1" })
          .children("Activity"),
        trace === undefined
          ? h.p
              .class("activity-empty")
              .children(
                "Publish a post to follow it from your browser through the network and back to your timeline.",
              )
          : h.div.class("activity-content").children(
              h.div
                .class("trace-actions")
                .attr("role", "group")
                .attr("aria-label", "Recent Create post actions")
                .children(
                  Arr.map(recent, ({ traceId, startedAt, handle }) =>
                    h.button
                      .key(traceId)
                      .class("ds-button ds-button-neutral")
                      .attrs({
                        type: "button",
                        "aria-pressed":
                          traceId === trace.traceId ? "true" : "false",
                      })
                      .on("click", Message.Select({ traceId }))
                      .children(handle, h.time(time.format(startedAt))),
                  ),
                ),
              traceDetail(h, trace),
            ),
      );
  },
}).pipe(Component.provide(ReadPostTrace.layer, { server: false }));
