/**
 * Names the spans and describes the trace data returned to the demo's Activity panel.
 */
import { Schema } from "effect";

/**
 * Names the spans that mark each service's work for a post.
 */
export const PostTraceSpan = {
  browser: "Activity.createPost",
  pds: "PdsRepository.write",
  relay: "Relay.ingest",
  appview: "AppView.ingest",
  timeline: "Timeline.read",
  observed: "Browser.timelineObserved",
} as const;

/**
 * Identifies the same repository commit in the PDS, Relay, and AppView spans.
 */
export const PostTraceCommit = "atproto.commit.cid";

/**
 * Records the time when the browser first adopted a matching result, in Unix milliseconds.
 */
export const PostTraceObservedAt = "app.timeline.observed_at";

/**
 * Decodes the action that started a timeline read.
 */
export const PostTimelineTrigger = Schema.Literals([
  "initial",
  "poll",
  "load-older",
]);

/**
 * The initial read, poll or older-page request identified by {@link PostTimelineTrigger}.
 */
export type PostTimelineTrigger = typeof PostTimelineTrigger.Type;

/**
 * Decodes the result of a timeline read relative to the published post version.
 */
export const PostTimelineOutcome = Schema.Literals(["match", "miss", "error"]);

/**
 * The match, miss or failure recorded by {@link PostTimelineOutcome}.
 */
export type PostTimelineOutcome = typeof PostTimelineOutcome.Type;

/**
 * Limits the number of earlier reads associated with a Create post trace.
 */
export const PostTimelineReadLimit = 6;

/**
 * Decodes a lowercase OpenTelemetry trace ID with 32 hexadecimal digits.
 */
export const PostTraceId = Schema.String.check(
  Schema.isPattern(/^(?!0{32}$)[a-f0-9]{32}$/u),
);

/**
 * A nonzero trace identifier validated by {@link PostTraceId}.
 */
export type PostTraceId = typeof PostTraceId.Type;

/**
 * Decodes the identity and start time of a Create post action in this browser.
 */
export const PostTraceAction = Schema.Struct({
  traceId: PostTraceId,
  startedAt: Schema.Finite,
});

/**
 * The browser trace and start time decoded by {@link PostTraceAction}.
 */
export type PostTraceAction = typeof PostTraceAction.Type;

/**
 * The OpenTelemetry attributes retained for inspection in the demo.
 */
export const PostTraceAttributes = [
  PostTraceCommit,
  PostTraceObservedAt,
  "atproto.auth.challenge",
  "http.request.method",
  "http.response.status_code",
  "url.path",
  "xrpc.nsid",
] as const;

/**
 * Decodes the spans returned by the demo gateway. Offsets are relative to the
 * start of the browser action and durations are in milliseconds. HTTP request
 * windows constrain the clock estimate used for cross-service offsets.
 */
export const PostTrace = Schema.Struct({
  clockAdjusted: Schema.optionalKey(Schema.Literal(true)),
  clockAlignment: Schema.optionalKey(
    Schema.Literals(["estimated", "inconsistent"]),
  ),
  timelineTraceId: Schema.optionalKey(PostTraceId),
  observedAtMs: Schema.optionalKey(Schema.Finite),
  timelineReads: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        traceId: PostTraceId,
        trigger: PostTimelineTrigger,
        outcome: PostTimelineOutcome,
      }),
    ),
  ),
  spans: Schema.Array(
    Schema.Struct({
      service: Schema.Literals([
        "browser",
        "pds-a",
        "pds-b",
        "relay",
        "appview",
      ]),
      id: Schema.String,
      traceId: PostTraceId,
      parentSpanId: Schema.optionalKey(Schema.String),
      name: Schema.String,
      kind: Schema.optionalKey(Schema.String),
      status: Schema.optionalKey(Schema.String),
      attributes: Schema.optionalKey(
        Schema.Record(Schema.String, Schema.String),
      ),
      startMs: Schema.Finite,
      durationMs: Schema.Finite,
    }),
  ),
});

/**
 * The decoded {@link PostTrace} shown for a single browser action.
 */
export type PostTrace = typeof PostTrace.Type;
