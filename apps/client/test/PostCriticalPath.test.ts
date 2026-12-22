import { type PostTrace, PostTraceSpan } from "@repo/domain/PostTrace";
import { Array as Arr } from "effect";
import { expect, it } from "vitest";
import { postTraceTiming } from "../src/PostCriticalPath";
import { recordedJourney } from "../src/RecordedTrace";

type Span = PostTrace["spans"][number];

const publishId = "000000000000000000000000000000ab";
const readId = "000000000000000000000000000000cd";

const span = (
  service: Span["service"],
  name: string,
  id: string,
  startMs: number,
  durationMs: number,
  parentSpanId?: string,
): Span => {
  const timing = {
    service,
    name,
    id,
    traceId:
      name === PostTraceSpan.timeline || name === "AppViewStore.timeline"
        ? readId
        : publishId,
    startMs,
    durationMs,
  };

  return parentSpanId === undefined ? timing : { ...timing, parentSpanId };
};

const trace = (
  pollStart: number,
  pollDuration: number,
  observation: number,
): PostTrace => ({
  timelineTraceId: readId,
  spans: [
    span("browser", PostTraceSpan.browser, "publish", 0, 86),
    span("pds-a", PostTraceSpan.pds, "write", 18, 34),
    span("pds-a", "sql.transaction", "commit", 44, 7, "write"),
    span("relay", PostTraceSpan.relay, "relay", 71, 20, "write"),
    span("relay", "RelayStore.append", "append", 85, 5, "relay"),
    span("appview", PostTraceSpan.appview, "index", 104, 39, "relay"),
    span("appview", "AppViewStore.apply", "apply", 122, 18, "index"),
    span(
      "browser",
      PostTraceSpan.timeline,
      "matching-poll",
      pollStart,
      pollDuration,
    ),
    span("appview", "AppViewStore.timeline", "timeline-store", pollStart, 1),
    span(
      "browser",
      PostTraceSpan.observed,
      "observed",
      observation,
      1,
      "publish",
    ),
  ],
});

const postCriticalPath = (recording: PostTrace) =>
  postTraceTiming(recording, publishId).path;

it("attributes the wall-clock delay through indexing and waiting for the matching poll", () => {
  const path = postCriticalPath(trace(475, 5, 482));

  expect(path).toMatchObject({
    durationMs: 482,
    largest: {
      label: "Wait for matching timeline poll",
      kind: "wait",
      durationMs: 335,
    },
    pollOverlapped: false,
  });
  expect(Arr.map(path?.steps ?? [], ({ durationMs }) => durationMs)).toEqual([
    18, 33, 20, 19, 14, 36, 335, 5, 2,
  ]);
});

it("charges only the time after the index commit when the matching poll overlaps it", () => {
  const path = postCriticalPath(trace(132, 16, 150));

  expect(path?.pollOverlapped).toBe(true);
  expect(Arr.some(path?.steps ?? [], ({ kind }) => kind === "wait")).toBe(
    false,
  );
  expect(
    Arr.findFirst(
      path?.steps ?? [],
      ({ label }) => label === "Matching timeline read",
    ),
  ).toMatchObject({
    value: { durationMs: 8 },
  });
  expect(
    Arr.reduce(path?.steps ?? [], 0, (sum, step) => sum + step.durationMs),
  ).toBe(150);
});

it("replays all five spans without a wait when the read overlaps indexing", () => {
  const journey = recordedJourney(trace(132, 16, 150), publishId);

  expect(Arr.map(journey?.steps ?? [], (step) => step.name)).toEqual([
    PostTraceSpan.browser,
    PostTraceSpan.pds,
    PostTraceSpan.relay,
    PostTraceSpan.appview,
    PostTraceSpan.timeline,
  ]);
  expect(journey?.waitShare).toBeUndefined();
});

it("clips an overlapping producer at the start of its consumer", () => {
  const action = trace(475, 5, 482);

  const spans = Arr.map(action.spans, (entry) =>
    entry.id === "commit" ? { ...entry, durationMs: 29 } : entry,
  );

  const path = postCriticalPath({ ...action, spans });

  expect(
    Arr.some(
      path?.steps ?? [],
      ({ label }) => label === "PDS to Relay handoff",
    ),
  ).toBe(false);
  expect(
    Arr.findFirst(
      path?.steps ?? [],
      ({ label }) => label === "PDS repository write",
    ),
  ).toMatchObject({
    value: { durationMs: 53 },
  });
  expect(
    Arr.reduce(path?.steps ?? [], 0, (sum, step) => sum + step.durationMs),
  ).toBe(482);
});

it("withholds a critical path when the commit, matching poll, or timing evidence is incomplete", () => {
  const action = trace(475, 5, 482);
  const spans = Arr.filter(action.spans, ({ id }) => id !== "apply");

  expect(postTraceTiming({ ...action, spans }, publishId)).toMatchObject({
    complete: false,
    visible: 482,
    indexed: undefined,
    path: undefined,
  });
  expect(postCriticalPath({ spans: action.spans })).toBeUndefined();
  expect(postCriticalPath(trace(132, 3, 150))).toBeUndefined();
});

it("withholds the path when the Relay span is present without its commit parent", () => {
  const action = trace(475, 5, 482);

  const spans = Arr.map(action.spans, (entry) =>
    entry.name === PostTraceSpan.relay
      ? { ...entry, parentSpanId: "unrelated" }
      : entry,
  );

  expect(postCriticalPath({ ...action, spans })).toBeUndefined();
});

it("uses the originally adopted result even when the write receipt arrives later", () => {
  const action = trace(475, 5, 1178);

  const spans = Arr.map(action.spans, (entry) =>
    entry.id === "publish" ? { ...entry, durationMs: 1175 } : entry,
  );

  expect(
    postTraceTiming(
      {
        ...action,
        spans,
        observedAtMs: 482,
        timelineReads: [
          { traceId: readId, trigger: "load-older", outcome: "match" },
        ],
      },
      publishId,
    ),
  ).toMatchObject({
    accepted: 1175,
    indexed: 140,
    visible: 482,
    complete: true,
    path: {
      durationMs: 482,
      largest: { label: "Wait for matching timeline read", durationMs: 335 },
    },
  });
});

it("withholds a breakdown for inconsistent clocks while keeping browser checkpoints", () => {
  expect(
    postTraceTiming(
      {
        ...trace(475, 5, 482),
        clockAlignment: "inconsistent",
      },
      publishId,
    ),
  ).toMatchObject({
    accepted: 86,
    visible: 482,
    complete: true,
    path: undefined,
  });
});
