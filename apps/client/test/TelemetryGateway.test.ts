import {
  PostTrace,
  PostTraceCommit,
  PostTraceObservedAt,
  PostTraceSpan,
} from "@repo/domain/PostTrace";
import { Array as Arr, Effect, Option, Schema } from "effect";
import { request } from "playwright";
import { createServer } from "vite";
import { expect, it } from "vitest";
import { telemetryGateway } from "../telemetryGateway";

const action = "ae3d09f05e3b04db424051ffca5aed4a";
const relay = "000000000000000000000000000000ed";
const appview = "00000000000000000000000000000abc";
const read = "000000000000000000000000000000ab";
const miss = "000000000000000000000000000000cd";
const commit = "bafyreih5o6eqlzevrrjviuneh2s2ukvognrdmagumoun6eg6fljoozwyha";
const epoch = 1_797_720_444_356_900_000n;

type FixtureAttribute = {
  readonly key: string;
  readonly value:
    | { readonly stringValue: string }
    | { readonly doubleValue: number };
};

type FixtureDetails = {
  readonly attributes?: ReadonlyArray<FixtureAttribute>;
  readonly links?: ReadonlyArray<{
    readonly traceId: string;
    readonly spanId: string;
    readonly attributes: ReadonlyArray<FixtureAttribute>;
  }>;
};

const batch = (
  service: string,
  name: string,
  spanId: string,
  startMs = 0,
  durationMs = 1,
  parentSpanId = "",
  extra: FixtureDetails = {},
) => ({
  resource: {
    attributes: [{ key: "service.name", value: { stringValue: service } }],
  },
  scopeSpans: [
    {
      spans: [
        {
          spanId,
          name,
          startTimeUnixNano: String(epoch + BigInt(startMs) * 1_000_000n),
          endTimeUnixNano: String(
            epoch + BigInt(startMs + durationMs) * 1_000_000n,
          ),
          parentSpanId,
          attributes: [
            { key: PostTraceCommit, value: { stringValue: commit } },
          ],
          ...extra,
        },
      ],
    },
  ],
});

const serveTempo = (scenario?: number | "linked" | "inconsistent") =>
  Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const linked = scenario === "linked" || scenario === "inconsistent";

      switch (url.pathname) {
        case "/api/traces/" + action:
          if (linked)
            return Response.json({
              batches: [
                batch("browser", PostTraceSpan.browser, "1", 0, 205),
                batch("browser", "POST", "2", 0, 200, "1"),
                batch("pds-a", "PDS createRecord", "3", -100, 20, "2"),
                batch("pds-a", PostTraceSpan.pds, "4", -99, 18, "3"),
                batch("relay", PostTraceSpan.relay, "5", -20, 20, "4"),
                batch("appview", PostTraceSpan.appview, "6", 33, 15, "5"),
                batch("appview", "AppViewStore.apply", "7", 40, 4, "6"),
                batch("browser", PostTraceSpan.observed, "8", 210, 1, "1", {
                  attributes: [
                    {
                      key: PostTraceObservedAt,
                      value: { doubleValue: Number(epoch) / 1_000_000 + 160.5 },
                    },
                  ],
                  links: [
                    {
                      traceId: read,
                      spanId: "9",
                      attributes: [
                        {
                          key: "app.timeline.trigger",
                          value: { stringValue: "poll" },
                        },
                        {
                          key: "app.timeline.outcome",
                          value: { stringValue: "match" },
                        },
                      ],
                    },
                    {
                      traceId: miss,
                      spanId: "a",
                      attributes: [
                        {
                          key: "app.timeline.trigger",
                          value: { stringValue: "poll" },
                        },
                        {
                          key: "app.timeline.outcome",
                          value: { stringValue: "miss" },
                        },
                      ],
                    },
                  ],
                }),
              ],
            });

          if (scenario !== undefined)
            return Response.json({
              batches: [
                batch("pds-a", "PDS createRecord", "3", 80 + scenario, 20, "2"),
                batch("pds-a", PostTraceSpan.pds, "4", 82 + scenario, 16, "3"),
                batch(
                  "relay",
                  PostTraceSpan.relay,
                  "5",
                  115 + scenario,
                  10,
                  "4",
                ),
                batch(
                  "appview",
                  PostTraceSpan.appview,
                  "6",
                  210 + scenario,
                  4,
                  "5",
                ),
                batch("browser", PostTraceSpan.browser, "1", 0, 180),
                batch("browser", "POST", "2", 10, 160, "1"),
                batch("browser", PostTraceSpan.observed, "7", 1096, 1, "1"),
              ],
            });

          return Response.json({
            batches: [
              batch("browser", PostTraceSpan.browser, "0000000000000001"),
              batch("pds-a", PostTraceSpan.pds, "0000000000000002"),
            ],
          });
        case "/api/search":
          expect(url.searchParams.get("q")).toContain(commit);

          return Response.json({
            traces: [{ traceID: "ed" }, { traceID: "abc" }],
          });
        case "/api/traces/" + relay:
          return Response.json({
            batches: [
              batch("relay", PostTraceSpan.relay, "0000000000000003"),
              batch(
                "relay",
                "Relay.verifyCommit",
                "0000000000000005",
                1,
                1,
                "0000000000000003",
              ),
              batch("relay", "Unrelated", "0000000000000006", 2, 1),
            ],
          });
        case "/api/traces/" + appview:
          return Response.json({
            batches: [
              batch("appview", PostTraceSpan.appview, "0000000000000004"),
            ],
          });
        case "/api/traces/" + read:
          return Response.json({
            batches: [
              batch("browser", PostTraceSpan.timeline, "9", 141, 16),
              batch("browser", "GET", "10", 142, 13, "9"),
              batch(
                "appview",
                "GET",
                "11",
                scenario === "inconsistent" ? 300 : 45,
                6,
                "10",
              ),
              batch("appview", "AppViewStore.timeline", "12", 45, 4, "11"),
            ],
          });
        default:
          return new Response(null, { status: 404 });
      }
    },
  });

const readActivity = Effect.fnUntraced(
  function* (scenario: number | "linked" | "inconsistent" | undefined) {
    const tempo = yield* Effect.acquireRelease(
      Effect.sync(() => serveTempo(scenario)),
      (server) => Effect.promise(() => server.stop(true)),
    );

    const gateway = yield* telemetryGateway({
      POST_TRACE_TEMPO_ORIGIN: tempo.url.origin,
    });

    const vite = yield* Effect.acquireRelease(
      Effect.promise(() =>
        createServer({
          configFile: false,
          plugins: [gateway],
          server: { host: "127.0.0.1", port: 0, watch: null, ws: false },
        }),
      ),
      (server) => Effect.promise(() => server.close()),
    );

    yield* Effect.promise(() => vite.listen());

    const local = yield* Effect.fromNullishOr(vite.resolvedUrls?.local[0]);

    const client = yield* Effect.acquireRelease(
      Effect.promise(() => request.newContext()),
      (context) => Effect.promise(() => context.dispose()),
    );

    const response = yield* Effect.promise(() =>
      client.get(new URL("/__telemetry/post/" + action, local).href),
    );

    expect(response.status()).toBe(200);

    const body = yield* Effect.promise(() => response.text());

    return yield* Schema.decodeEffect(Schema.fromJsonString(PostTrace))(body);
  },
  (effect) => Effect.scoped(effect),
);

it("joins exported spans when Tempo search omits leading zeros from trace IDs", () =>
  Effect.gen(function* () {
    const trace = yield* readActivity(undefined);

    expect(Arr.map(trace.spans, (span) => span.service)).toEqual([
      "browser",
      "pds-a",
      "relay",
      "appview",
      "relay",
    ]);
    expect(Arr.map(trace.spans, (span) => span.name)).toContain(
      "Relay.verifyCommit",
    );
    expect(Arr.map(trace.spans, (span) => span.name)).not.toContain(
      "Unrelated",
    );
  }).pipe(Effect.runPromise));

it.each([-1000, 0, 1000])(
  "orders a round trip with a server clock difference of %i ms",
  (clockSkew) =>
    Effect.gen(function* () {
      const trace = yield* readActivity(clockSkew);

      expect(trace.clockAdjusted).toBe(clockSkew === 0 ? undefined : true);
      expect(
        Arr.map(trace.spans, (span) => [
          span.name,
          span.startMs,
          span.durationMs,
        ]),
      ).toEqual([
        [PostTraceSpan.browser, 0, 180],
        ["POST", 10, 160],
        ["PDS createRecord", 80, 20],
        [PostTraceSpan.pds, 82, 16],
        [PostTraceSpan.relay, 115, 10],
        [PostTraceSpan.appview, 210, 4],
        [PostTraceSpan.observed, 1096, 1],
      ]);
    }).pipe(Effect.runPromise),
);

it("uses both request windows to align the AppView read and preserves first observation", () =>
  Effect.gen(function* () {
    const trace = yield* readActivity("linked");

    expect(trace.clockAlignment).toBe("estimated");
    expect(trace.observedAtMs).toBeCloseTo(160.5, 2);
    expect(trace.timelineReads).toEqual([
      { traceId: read, trigger: "poll", outcome: "match" },
      { traceId: miss, trigger: "poll", outcome: "miss" },
    ]);

    const handler = Option.getOrThrow(
      Arr.findFirst(trace.spans, (span) => span.id === "11"),
    );

    expect(handler.startMs).toBeGreaterThanOrEqual(142);
    expect(handler.startMs + handler.durationMs).toBeLessThanOrEqual(155);
    expect(
      Option.getOrThrow(
        Arr.findFirst(
          trace.spans,
          (span) => span.name === PostTraceSpan.observed,
        ),
      ).startMs,
    ).toBe(210);
  }).pipe(Effect.runPromise));

it("reports inconsistent alignment when the HTTP windows do not intersect", () =>
  Effect.gen(function* () {
    const trace = yield* readActivity("inconsistent");

    expect(trace.clockAlignment).toBe("inconsistent");
    expect(trace.clockAdjusted).toBeUndefined();
  }).pipe(Effect.runPromise));
