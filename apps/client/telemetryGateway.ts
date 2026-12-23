import {
  PostTimelineOutcome,
  PostTimelineReadLimit,
  PostTimelineTrigger,
  PostTrace,
  PostTraceAttributes,
  PostTraceCommit,
  PostTraceId,
  PostTraceObservedAt,
  PostTraceSpan,
} from "@repo/domain/PostTrace";
import {
  Array as Arr,
  Effect,
  ManagedRuntime,
  Number as Num,
  Option,
  Order,
  Record as Rec,
  Result,
  Schema,
  String as Text,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import type { Plugin } from "vite";

const tracePath = "/__telemetry/post/";
const ingestPath = "/__telemetry/v1/traces";

const Attribute = Schema.Struct({
  key: Schema.String,
  value: Schema.Struct({
    stringValue: Schema.optionalKey(Schema.String),
    intValue: Schema.optionalKey(Schema.Union([Schema.String, Schema.Int])),
    doubleValue: Schema.optionalKey(Schema.Finite),
  }),
});

const Time = Schema.String.check(Schema.isPattern(/^\d{1,21}$/u));
const OtlpEnum = Schema.Union([Schema.String, Schema.Int]);

const Link = Schema.Struct({
  traceId: Schema.String,
  spanId: Schema.String,
  attributes: Schema.optionalKey(Schema.Array(Attribute)),
});

const attributeKeys = new Set<string>(PostTraceAttributes);

const Span = Schema.Struct({
  spanId: Schema.String,
  parentSpanId: Schema.optionalKey(Schema.String),
  name: Schema.String,
  kind: Schema.optionalKey(OtlpEnum),
  status: Schema.optionalKey(
    Schema.Struct({ code: Schema.optionalKey(OtlpEnum) }),
  ),
  links: Schema.optionalKey(Schema.Array(Link)),
  startTimeUnixNano: Time,
  endTimeUnixNano: Time,
  attributes: Schema.optionalKey(Schema.Array(Attribute)),
});

const Batches = Schema.Array(
  Schema.Struct({
    resource: Schema.optionalKey(
      Schema.Struct({
        attributes: Schema.optionalKey(Schema.Array(Attribute)),
      }),
    ),
    scopeSpans: Schema.optionalKey(
      Schema.Array(Schema.Struct({ spans: Schema.Array(Span) })),
    ),
  }),
);

const Trace = Schema.Union([
  Schema.Struct({ batches: Batches }),
  Schema.Struct({ resourceSpans: Batches }),
]);

const Search = Schema.Struct({
  traces: Schema.optionalKey(
    // Tempo search can omit leading zeros from a trace ID.
    Schema.Array(
      Schema.Struct({
        traceID: Schema.String.check(
          Schema.isPattern(/^(?!0+$)[a-f0-9]{1,32}$/u),
        ),
      }),
    ),
  ),
});

const Service = Schema.Literals([
  "browser",
  "pds-a",
  "pds-b",
  "relay",
  "appview",
]);

const isService = Schema.is(Service);
const isTraceId = Schema.is(PostTraceId);
const isReadTrigger = Schema.is(PostTimelineTrigger);
const isReadOutcome = Schema.is(PostTimelineOutcome);

const isCommitCid = Schema.is(
  Schema.String.check(Schema.isPattern(/^b[a-z2-7]{30,100}$/u)),
);

const encodeTrace = Schema.encodeEffect(Schema.fromJsonString(PostTrace));

type Attribute = typeof Attribute.Type;

const hexId = (id: string, bytes: number) => {
  if (id.length === bytes * 2 && /^[0-9a-f]+$/iu.test(id))
    return Text.toLowerCase(id);

  const decoded = Schema.decodeOption(Schema.Uint8ArrayFromBase64)(id);

  return Option.isSome(decoded) && decoded.value.length === bytes
    ? Option.getOrElse(
        Schema.encodeOption(Schema.Uint8ArrayFromHex)(decoded.value),
        () => id,
      )
    : id;
};

const enumLabel = (
  labels: ReadonlyArray<string>,
  value?: typeof OtlpEnum.Type,
) =>
  labels[Number(value ?? 0)] ??
  Text.toLowerCase(
    Text.replace(String(value), /^(SPAN_KIND|STATUS_CODE)_/u, ""),
  );

const kinds = [
  "unspecified",
  "internal",
  "server",
  "client",
  "producer",
  "consumer",
];

const statuses = ["unset", "ok", "error"];

const readableAttributes = (attributes: ReadonlyArray<Attribute> = []) =>
  Rec.fromEntries(
    Arr.filterMap(attributes, ({ key, value }) => {
      const entry = value.stringValue ?? value.intValue ?? value.doubleValue;

      return attributeKeys.has(key) && entry !== undefined
        ? Result.succeed([key, String(entry)] as const)
        : Result.failVoid;
    }),
  );

const stringAttribute = (
  key: string,
  attributes: ReadonlyArray<Attribute> = [],
) =>
  Option.getOrUndefined(Arr.findFirst(attributes, (entry) => entry.key === key))
    ?.value.stringValue;

const queryTempo = (url: URL) =>
  HttpClient.get(url, { headers: { accept: "application/json" } }).pipe(
    Effect.flatMap((response) =>
      response.status === 404
        ? Effect.as(Effect.ignore(response.arrayBuffer), null)
        : HttpClientResponse.filterStatusOk(response).pipe(
            Effect.flatMap((value) => value.json),
          ),
    ),
  );

const readTrace = Effect.fnUntraced(function* (tempo: string, traceId: string) {
  const body = yield* queryTempo(new URL("/api/traces/" + traceId, tempo));

  if (body === null) return [];

  const trace = yield* Schema.decodeUnknownEffect(Trace)(body);
  const batches = "batches" in trace ? trace.batches : trace.resourceSpans;

  return Arr.flatMap(batches, (batch) => {
    const service = stringAttribute("service.name", batch.resource?.attributes);

    if (!isService(service)) return [];

    return Arr.flatMap(batch.scopeSpans ?? [], ({ spans }) =>
      Arr.map(spans, (span) => ({ ...span, service, traceId })),
    );
  });
});

type TraceSpan = PostTrace["spans"][number];

type TraceResponse = { -readonly [Key in keyof PostTrace]: PostTrace[Key] };

const byOffset = Order.mapInput(
  Order.Number,
  (span: TraceSpan) => span.startMs,
);

const endMs = (span: TraceSpan) => span.startMs + span.durationMs;

const alignServerClock = (
  spans: ReadonlyArray<TraceSpan>,
  observation?: number,
  timelineTraceId?: string,
) => {
  const windows = Arr.filterMap(spans, (server) => {
    const pds = server.service === "pds-a" || server.service === "pds-b";

    const timeline =
      server.service === "appview" &&
      server.traceId === timelineTraceId &&
      server.name === "GET";

    if (
      (!pds && !timeline) ||
      server.parentSpanId === undefined ||
      (server.kind !== "server" &&
        server.name !== "PDS createRecord" &&
        !timeline)
    )
      return Result.failVoid;

    return Arr.findFirst(
      spans,
      (client) =>
        client.service === "browser" &&
        client.traceId === server.traceId &&
        client.id === server.parentSpanId &&
        (pds
          ? client.name === "POST" ||
            client.name === "BrowserLogin.requestAttempt"
          : client.name === "GET"),
    ).pipe(
      Option.match({
        onNone: () => Result.failVoid,
        onSome: (client) =>
          Result.succeed({
            earliest: client.startMs - server.startMs,
            latest: endMs(client) - endMs(server),
          }),
      }),
    );
  });

  if (!Arr.isReadonlyArrayNonEmpty(windows)) return { shift: 0 };

  // The demo services share a host clock. Each paired request bounds its offset
  // from the browser, even when the write and the matching read overlap.
  const earliest = Arr.reduce(windows, -Infinity, (limit, window) =>
    Math.max(limit, window.earliest),
  );

  const responseLimit = Arr.reduce(windows, Infinity, (limit, window) =>
    Math.min(limit, window.latest),
  );

  const read = Option.getOrUndefined(
    Arr.findFirst(
      spans,
      (span) =>
        span.traceId === timelineTraceId &&
        span.name === PostTraceSpan.timeline,
    ),
  );

  const index = Option.getOrUndefined(
    Arr.findFirst(
      spans,
      (span) =>
        span.name === "AppViewStore.apply" &&
        span.status !== "error" &&
        Arr.some(
          spans,
          (parent) =>
            parent.name === PostTraceSpan.appview &&
            parent.status !== "error" &&
            parent.traceId === span.traceId &&
            parent.id === span.parentSpanId,
        ),
    ),
  );

  const latest = Math.min(
    responseLimit,
    index
      ? Math.min(read ? endMs(read) : Infinity, observation ?? Infinity) -
          endMs(index)
      : Infinity,
  );

  return earliest > latest
    ? { shift: 0, alignment: "inconsistent" as const }
    : {
        shift: Num.between(0, { minimum: earliest, maximum: latest })
          ? 0
          : (earliest + latest) / 2,
        alignment: "estimated" as const,
      };
};

const readDownstream = Effect.fnUntraced(function* (
  tempo: string,
  commit: string,
  startSecond: number,
  missing: { readonly relay: boolean; readonly appview: boolean },
) {
  const search = new URL("/api/search", tempo);

  search.search = new URLSearchParams({
    q: `{ span.${PostTraceCommit} = "${commit}" && (resource.service.name = "relay" || resource.service.name = "appview") }`,
    start: String(startSecond - 5),
    end: String(startSecond + 90),
    limit: "8",
  }).toString();

  const body = yield* queryTempo(search);

  if (body === null) return [];

  const { traces } = yield* Schema.decodeUnknownEffect(Search)(body);

  const tracesById = yield* Effect.forEach(
    traces ?? [],
    ({ traceID }) => readTrace(tempo, Text.padStart(traceID, 32, "0")),
    { concurrency: 4 },
  );

  return Arr.flatMap(tracesById, (spans) => {
    const children = Arr.groupBy(spans, (span) =>
      hexId(span.parentSpanId ?? "", 8),
    );

    const related = Arr.filter(
      spans,
      (span) =>
        ((missing.relay &&
          span.service === "relay" &&
          span.name === PostTraceSpan.relay) ||
          (missing.appview &&
            span.service === "appview" &&
            span.name === PostTraceSpan.appview)) &&
        stringAttribute(PostTraceCommit, span.attributes) === commit,
    );

    // Walk breadth first. Multiple matching roots may lead to the same span.
    const recovered = new Map<string, (typeof related)[number]>();
    let frontier = related;

    while (frontier.length > 0) {
      frontier = Arr.flatMap(frontier, (span) => {
        const id = hexId(span.spanId, 8);

        if (recovered.has(id)) return [];
        recovered.set(id, span);

        return children[id] ?? [];
      });
    }

    return Arr.fromIterable(recovered.values());
  });
});

type Spans = Effect.Success<ReturnType<typeof readTrace>>;

const linkedReads = Effect.fnUntraced(function* (
  tempo: string,
  traceId: string,
  action: Spans,
  legacy: Spans,
) {
  const observed = Option.getOrUndefined(
    Arr.findFirst(
      action,
      (span) =>
        span.service === "browser" && span.name === PostTraceSpan.observed,
    ),
  );

  // The matching link comes first. Earlier reads are useful as context, and
  // never change which timeline supplies the post visibility checkpoint.
  const links = Arr.take(observed?.links ?? [], PostTimelineReadLimit + 1);
  const link = links[0];
  const linkedId = link && hexId(link.traceId, 16);

  const timelineTraceId =
    linkedId !== traceId && isTraceId(linkedId) ? linkedId : undefined;

  const timeline =
    timelineTraceId === undefined
      ? []
      : yield* readTrace(tempo, timelineTraceId);

  const timelineRoot =
    link !== undefined &&
    Arr.some(
      timeline,
      (span) =>
        span.service === "browser" &&
        span.name === PostTraceSpan.timeline &&
        hexId(span.spanId, 8) === hexId(link.spanId, 8),
    );

  const related = timelineRoot ? Arr.appendAll(legacy, timeline) : legacy;

  const timelineReads = Arr.filterMap(
    links,
    ({ traceId: linked, attributes }, index) => {
      const readId = hexId(linked, 16);
      const trigger = stringAttribute("app.timeline.trigger", attributes);
      const outcome = stringAttribute("app.timeline.outcome", attributes);

      return isTraceId(readId) &&
        readId !== traceId &&
        isReadTrigger(trigger) &&
        isReadOutcome(outcome) &&
        (index === 0 ? outcome === "match" : outcome !== "match")
        ? Result.succeed({ traceId: readId, trigger, outcome })
        : Result.failVoid;
    },
  );

  return { related, timelineTraceId, timelineReads };
});

const missingHandoffs = Effect.fnUntraced(function* (
  tempo: string,
  traceId: string,
  action: Spans,
  root: Spans[number],
) {
  const pds = Arr.findFirst(
    action,
    (span) =>
      (span.service === "pds-a" || span.service === "pds-b") &&
      span.name === PostTraceSpan.pds,
  );

  const write = Option.getOrUndefined(pds);

  const serverStart = BigInt(
    write?.startTimeUnixNano ?? root.startTimeUnixNano,
  );

  const startSecond = Number(serverStart / 1_000_000_000n);
  const commit = stringAttribute(PostTraceCommit, write?.attributes);

  const hasRelay = Arr.some(
    action,
    (span) => span.name === PostTraceSpan.relay,
  );

  const hasAppView = Arr.some(
    action,
    (span) => span.name === PostTraceSpan.appview,
  );

  const downstream =
    isCommitCid(commit) && !(hasRelay && hasAppView)
      ? yield* readDownstream(tempo, commit, startSecond, {
          relay: !hasRelay,
          appview: !hasAppView,
        })
      : [];

  return Arr.filter(downstream, (span) => span.traceId !== traceId);
});

const readPostTrace = Effect.fnUntraced(function* (
  tempo: string,
  traceId: string,
) {
  const action = yield* readTrace(tempo, traceId);

  const root = Option.getOrUndefined(
    Arr.findFirst(
      action,
      (span) =>
        span.service === "browser" && span.name === PostTraceSpan.browser,
    ),
  );

  if (!root) return { spans: [] } satisfies PostTrace;

  const start = BigInt(root.startTimeUnixNano);
  const legacy = yield* missingHandoffs(tempo, traceId, action, root);

  const { related, timelineTraceId, timelineReads } = yield* linkedReads(
    tempo,
    traceId,
    action,
    legacy,
  );

  const spans = Arr.map(Arr.appendAll(action, related), (span) => {
    const begin = BigInt(span.startTimeUnixNano);

    const normalized = {
      service: span.service,
      id: hexId(span.spanId, 8),
      traceId: span.traceId,
      name: span.name,
      kind: enumLabel(kinds, span.kind),
      status: enumLabel(statuses, span.status?.code),
      attributes: readableAttributes(span.attributes),
      startMs: Number(begin - start) / 1_000_000,
      durationMs: Number(BigInt(span.endTimeUnixNano) - begin) / 1_000_000,
    };

    return span.parentSpanId === undefined
      ? normalized
      : { ...normalized, parentSpanId: hexId(span.parentSpanId, 8) };
  });

  const marker = Option.getOrUndefined(
    Arr.findFirst(
      spans,
      (span) =>
        span.service === "browser" &&
        span.traceId === traceId &&
        span.name === PostTraceSpan.observed,
    ),
  );

  const adoptedAt = Number(marker?.attributes[PostTraceObservedAt]);
  const historicalOffset = adoptedAt - Number(start) / 1_000_000;

  const observedAtMs =
    Number.isFinite(historicalOffset) &&
    historicalOffset >= 0 &&
    marker !== undefined &&
    historicalOffset <= marker.startMs
      ? historicalOffset
      : undefined;

  const { shift, alignment } = alignServerClock(
    spans,
    observedAtMs ?? marker?.startMs,
    timelineTraceId,
  );

  const aligned = Arr.map(spans, (span) =>
    shift === 0 || span.service === "browser"
      ? span
      : { ...span, startMs: span.startMs + shift },
  );

  const sorted = Arr.sort(aligned, byOffset);

  const response: TraceResponse = { spans: sorted };

  if (shift !== 0) response.clockAdjusted = true;

  if (alignment !== undefined) response.clockAlignment = alignment;

  if (timelineTraceId !== undefined) response.timelineTraceId = timelineTraceId;

  if (observedAtMs !== undefined) response.observedAtMs = observedAtMs;

  if (timelineReads.length > 0) response.timelineReads = timelineReads;

  return response;
});

const loopback = (setting: string, configured: string) => {
  return Schema.decodeEffect(
    Schema.URLFromString.check(
      Schema.makeFilter(
        (url) =>
          url.protocol === "http:" &&
          url.hostname === "127.0.0.1" &&
          url.href === url.origin + "/",
        { message: setting + " must be a loopback HTTP origin." },
      ),
    ),
  )(configured).pipe(Effect.map((url) => url.origin));
};

/**
 * Connects the dev frontend to the local Collector and exposes only post traces from Tempo.
 */
export const telemetryGateway = Effect.fnUntraced(function* (
  env: Readonly<Record<string, string>>,
) {
  const otlp = yield* loopback(
    "POST_TRACE_OTLP_ORIGIN",
    env["POST_TRACE_OTLP_ORIGIN"] ?? "http://127.0.0.1:4318",
  );

  const tempo = yield* loopback(
    "POST_TRACE_TEMPO_ORIGIN",
    env["POST_TRACE_TEMPO_ORIGIN"] ?? "http://127.0.0.1:3200",
  );

  return plugin(otlp, tempo);
});

function plugin(otlp: string, tempo: string): Plugin {
  return {
    name: "atproto-post-telemetry",
    apply: "serve",
    config: () => ({
      server: {
        proxy: {
          ["^" + ingestPath + "$"]: {
            target: otlp,
            rewrite: () => "/v1/traces",
            configure: (proxy) =>
              proxy.on("proxyReq", (request) => {
                request.removeHeader("authorization");
                request.removeHeader("cookie");
              }),
          },
        },
      },
    }),
    configureServer(server) {
      const http = ManagedRuntime.make(FetchHttpClient.layer);

      server.httpServer?.once("close", () => {
        void http.dispose();
      });
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");

        if (!Text.startsWith(url.pathname, tracePath)) {
          next();

          return;
        }

        const traceId = Text.slice(url.pathname, tracePath.length);

        if (req.method !== "GET" || !isTraceId(traceId)) {
          res.writeHead(404).end();

          return;
        }

        void http.runPromise(
          readPostTrace(tempo, traceId).pipe(
            Effect.flatMap(encodeTrace),
            Effect.provideService(FetchHttpClient.RequestInit, {
              redirect: "error",
            }),
            Effect.timeout("4 seconds"),
            Effect.match({
              onFailure: () =>
                res.writeHead(503, { "cache-control": "no-store" }).end(),
              onSuccess: (trace) =>
                res
                  .writeHead(200, {
                    "content-type": "application/json",
                    "cache-control": "no-store",
                  })
                  .end(trace),
            }),
          ),
        );
      });
    },
  };
}
