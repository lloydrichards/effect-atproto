import { type PostTrace, PostTraceSpan } from "@repo/domain/PostTrace";
import { Array as Arr, Option } from "effect";

type Span = PostTrace["spans"][number];

const spanEnd = (span: Span) => span.startMs + span.durationMs;

type Interval = {
  readonly label: string;
  readonly kind: "work" | "handoff" | "wait";
  readonly durationMs: number;
};

const interval = (
  label: string,
  kind: Interval["kind"],
  from: number,
  to: number,
): Interval => ({ label, kind, durationMs: to - from });

/** Resolves the checkpoints and span evidence used throughout Activity. */
export const postTraceTiming = (trace: PostTrace, traceId: string) => {
  const find = (name: string, id: string, parent?: Span) =>
    Option.getOrUndefined(
      Arr.findFirst(
        trace.spans,
        (span) =>
          span.name === name &&
          span.traceId === id &&
          span.status !== "error" &&
          (parent === undefined || span.parentSpanId === parent.id),
      ),
    );

  const publish = find(PostTraceSpan.browser, traceId);
  const write = find(PostTraceSpan.pds, traceId);
  const relay = write && find(PostTraceSpan.relay, traceId, write);
  const appview = relay && find(PostTraceSpan.appview, traceId, relay);
  const commit = write && find("sql.transaction", traceId, write);
  const append = relay && find("RelayStore.append", traceId, relay);
  const apply = appview && find("AppViewStore.apply", traceId, appview);

  const linked =
    trace.timelineTraceId === traceId ? undefined : trace.timelineTraceId;

  const read = linked && find(PostTraceSpan.timeline, linked);

  const details =
    linked &&
    Arr.some(
      trace.spans,
      (span) =>
        span.service === "appview" &&
        span.traceId === linked &&
        span.name === "AppViewStore.timeline",
    );

  const observed = publish && find(PostTraceSpan.observed, traceId, publish);

  const accepted = publish && spanEnd(publish);
  const indexed = apply && spanEnd(apply);
  const visible = observed && (trace.observedAtMs ?? observed.startMs);

  const checkpoints = { accepted, indexed, visible };

  if (
    !publish ||
    !write ||
    !relay ||
    !appview ||
    !commit ||
    !append ||
    indexed === undefined ||
    !read ||
    !details ||
    visible === undefined
  )
    return { ...checkpoints, complete: false, path: undefined };

  const trigger = trace.timelineReads?.[0]?.trigger;

  const path =
    trace.clockAlignment === "inconsistent"
      ? undefined
      : postCriticalPath({
          publish,
          write,
          relay,
          appview,
          commit,
          append,
          indexed,
          read,
          visible,
          scheduled: trigger === undefined || trigger === "poll",
        });

  return { ...checkpoints, complete: true, path };
};

// Producers can finish after consumers start. Measure only the portion of
// each phase that can have delayed visibility.
const postCriticalPath = ({
  publish,
  write,
  relay,
  appview,
  commit,
  append,
  indexed,
  read,
  visible,
  scheduled,
}: {
  readonly publish: Span;
  readonly write: Span;
  readonly relay: Span;
  readonly appview: Span;
  readonly commit: Span;
  readonly append: Span;
  readonly indexed: number;
  readonly read: Span;
  readonly visible: number;
  readonly scheduled: boolean;
}) => {
  const start = publish.startMs;
  const atPds = write.startMs;
  const atRelay = relay.startMs;
  const atAppView = appview.startMs;
  const commitReady = Math.min(spanEnd(commit), atRelay);
  const relayReady = Math.min(spanEnd(append), atAppView);
  const readAfterReady = Math.max(indexed, read.startMs);
  const readEnd = spanEnd(read);

  const intervals = [
    interval("Before repository write", "work", start, atPds),
    interval("PDS repository write", "work", atPds, commitReady),
    interval("PDS to Relay handoff", "handoff", commitReady, atRelay),
    interval("Relay verification and append", "work", atRelay, relayReady),
    interval("Relay to AppView handoff", "handoff", relayReady, atAppView),
    interval("AppView indexing", "work", atAppView, indexed),
    interval(
      scheduled
        ? "Wait for matching timeline poll"
        : "Wait for matching timeline read",
      "wait",
      indexed,
      readAfterReady,
    ),
    interval("Matching timeline read", "work", readAfterReady, readEnd),
    interval(
      "Read completion to browser observation",
      "handoff",
      readEnd,
      visible,
    ),
  ];

  if (Arr.some(intervals, ({ durationMs }) => durationMs < 0)) return undefined;

  const steps = Arr.filter(intervals, ({ durationMs }) => durationMs > 0);

  if (!Arr.isReadonlyArrayNonEmpty(steps)) return undefined;

  const largest = Arr.reduce(steps, steps[0], (best, step) =>
    step.durationMs > best.durationMs ? step : best,
  );

  return {
    spans: { publish, write, relay, appview, read },
    steps,
    largest,
    durationMs: visible - start,
    pollOverlapped: read.startMs < indexed,
  };
};
