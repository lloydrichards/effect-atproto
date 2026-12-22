import {
  expectSpan,
  fixture,
  openFixture,
  release,
  runFixture,
} from "./support/fixture";
import {
  PostTimelineReadLimit,
  type PostTrace,
  PostTraceObservedAt,
  PostTraceSpan,
} from "@repo/domain/PostTrace";
import {
  Array as Arr,
  ConfigProvider,
  Deferred,
  Effect,
  Option,
  Schema,
} from "effect";
import { chromium, type Page, type Route } from "playwright";
import { beforeEach, describe, expect, it } from "vitest";
import { serverPostTelemetry } from "../../../infra/PostTelemetry";
import { browserTimestamp } from "./support/page";
import { startStack } from "./support/stack";

const Attribute = Schema.Struct({
  key: Schema.String,
  value: Schema.Struct({
    stringValue: Schema.optionalKey(Schema.String),
    doubleValue: Schema.optionalKey(Schema.Finite),
    intValue: Schema.optionalKey(Schema.Union([Schema.Int, Schema.String])),
  }),
});

const Span = Schema.Struct({
  spanId: Schema.String,
  parentSpanId: Schema.optionalKey(Schema.String),
  name: Schema.String,
  status: Schema.Struct({ code: Schema.Int }),
  attributes: Schema.Array(Attribute),
  links: Schema.Array(Schema.Struct({ attributes: Schema.Array(Attribute) })),
});

const readExport = Schema.decodeUnknownEffect(
  Schema.Struct({
    resourceSpans: Schema.Array(
      Schema.Struct({
        scopeSpans: Schema.Array(Schema.Struct({ spans: Schema.Array(Span) })),
      }),
    ),
  }),
);

const getAttribute = (
  attributes: ReadonlyArray<typeof Attribute.Type>,
  name: string,
) =>
  Option.getOrUndefined(Arr.findFirst(attributes, ({ key }) => key === name))
    ?.value;

const getReadLink = (attributes: ReadonlyArray<typeof Attribute.Type>) => ({
  trigger: getAttribute(attributes, "app.timeline.trigger")?.stringValue,
  outcome: getAttribute(attributes, "app.timeline.outcome")?.stringValue,
});

const createRecord = "**/xrpc/com.atproto.repo.createRecord";

type ExportedSpan = typeof Span.Type;

const startCollector = (spans: Array<ExportedSpan>) =>
  Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 404 });

      return Effect.gen(function* () {
        const payload: unknown = yield* fixture(() => request.json());
        const { resourceSpans } = yield* readExport(payload);

        for (const { scopeSpans } of resourceSpans)
          for (const { spans: exported } of scopeSpans) spans.push(...exported);

        return Response.json({});
      }).pipe(Effect.runPromise);
    },
  });

const collectorFor = (spans: Array<ExportedSpan>) =>
  Effect.acquireRelease(
    Effect.sync(() => startCollector(spans)),
    (server) => release(() => server.stop(true)),
  );

it("exports the Relay verification spans with both parent links", (context) =>
  Effect.gen(function* () {
    const spans: Array<ExportedSpan> = [];
    const collector = yield* collectorFor(spans);

    const config = ConfigProvider.fromEnvRecord({
      OTEL_TRACES_EXPORTER: "otlp",
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url.origin,
    });

    // Closing the exporter flushes the batch before the collector shuts down.
    yield* Effect.void.pipe(
      Effect.withSpan("Relay.verifyCommit"),
      Effect.withSpan("Relay.verifyIncrement"),
      Effect.withSpan(PostTraceSpan.relay),
      Effect.provide(serverPostTelemetry("relay")),
      Effect.provideService(ConfigProvider.ConfigProvider, config),
    );

    const named = (name: string) =>
      expectSpan(Arr.findFirst(spans, (span) => span.name === name));

    const increment = named("Relay.verifyIncrement");
    expect(increment.parentSpanId).toBe(named(PostTraceSpan.relay).spanId);
    expect(named("Relay.verifyCommit").parentSpanId).toBe(increment.spanId);
  }).pipe(Effect.scoped, runFixture(context)));

const mockTimelineReads = (
  page: Page,
  headers: Record<string, string>,
  receipt: Deferred.Deferred<void>,
) => {
  let committed = false;
  let headReads = 0;

  const fetchTimeline = (route: Route) => {
    if (!committed) return route.continue();

    const url = new URL(route.request().url());

    if (url.searchParams.has("cursor")) {
      url.searchParams.delete("cursor");

      return Effect.gen(function* () {
        const response = yield* fixture(() => route.fetch({ url: url.href }));

        yield* fixture(() => route.fulfill({ response }));
      }).pipe(Effect.runPromise);
    }

    headReads++;

    return headReads === 1
      ? route.fulfill({
          status: 503,
          headers,
          json: { error: "InternalServerError" },
        })
      : route.fulfill({
          headers,
          json: { posts: [], cursor: "fixture-cursor" },
        });
  };

  const fetchWrite = (route: Route) =>
    Effect.gen(function* () {
      const response = yield* fixture(() => route.fetch());

      if (response.ok()) {
        committed = true;
        yield* Deferred.await(receipt);
      }

      yield* fixture(() => route.fulfill({ response }));
    }).pipe(Effect.runPromise);

  return Effect.gen(function* () {
    yield* fixture(() =>
      page.route("**/xrpc/com.example.appview.getTimeline*", fetchTimeline),
    );
    yield* fixture(() => page.route(createRecord, fetchWrite));
  });
};

const expectLatePdsSpan = Effect.fnUntraced(function* (
  page: Page,
  origin: string,
) {
  const activity = page.getByRole("region", { name: "Activity" });

  const traceId = yield* fixture(() =>
    activity.locator(".trace-id code").textContent(),
  ).pipe(Effect.flatMap(Effect.fromNullishOr));

  const root = {
    service: "browser",
    name: PostTraceSpan.browser,
    id: "0000000000000001",
    traceId,
    startMs: 0,
    durationMs: 30,
    status: "error",
  } satisfies PostTrace["spans"][number];

  const pds = {
    service: "pds-a",
    name: "Pds.verifyOAuth",
    id: "0000000000000002",
    parentSpanId: root.id,
    traceId,
    startMs: 5,
    durationMs: 10,
    status: "error",
  } satisfies PostTrace["spans"][number];

  let includePds = false;

  yield* fixture(() =>
    page.route(origin + "/__telemetry/post/" + traceId, (route) =>
      route.fulfill({ json: { spans: includePds ? [root, pds] : [root] } }),
    ),
  );
  yield* fixture(() =>
    activity.getByText("Inspect spans", { exact: true }).click(),
  );
  yield* fixture(() => page.clock.fastForward(1000));
  yield* fixture(() =>
    activity.getByText(root.name, { exact: true }).waitFor(),
  );

  expect(
    yield* fixture(() => activity.getByText(pds.name, { exact: true }).count()),
  ).toBe(0);
  includePds = true;
  yield* fixture(() => page.clock.fastForward(1000));

  yield* fixture(() => activity.getByText(pds.name, { exact: true }).waitFor());
});

const rejectWrites = Effect.fnUntraced(function* (
  page: Page,
  headers: Record<string, string>,
) {
  yield* fixture(() => page.unroute(createRecord));
  yield* fixture(() =>
    page.route(createRecord, (route) =>
      route.fulfill({
        status: 400,
        headers,
        json: { error: "InvalidRequest" },
      }),
    ),
  );
});

const startObservation = Effect.gen(function* () {
  const spans: Array<ExportedSpan> = [];

  const collector = yield* collectorFor(spans);

  const stack = yield* startStack("direct", {
    otlp: collector.url.origin,
    tempo: collector.url.origin,
  });

  const browser = yield* Effect.acquireRelease(
    fixture(() => chromium.launch()),
    (instance) => release(() => instance.close()),
  );

  const receipt = yield* Deferred.make<void>();
  yield* Effect.addFinalizer(() => Deferred.succeed(receipt, undefined));

  const page = yield* fixture(() => browser.newPage());
  yield* Effect.addFinalizer(() =>
    release(() => page.unrouteAll({ behavior: "ignoreErrors" })),
  );

  const headers = { "access-control-allow-origin": stack.client };

  return { page, receipt, stack, headers, spans };
});

describe("timeline observation", () => {
  let session: Effect.Success<typeof startObservation>;

  beforeEach((context) =>
    openFixture(
      context,
      Effect.map(startObservation, (value) => {
        session = value;
      }),
    ),
  );

  // Start OAuth only once the fixture owns a live stack and browser.
  beforeEach((context) =>
    Effect.gen(function* () {
      const { page, receipt, stack, headers } = session;
      yield* fixture(() => page.clock.install());
      yield* fixture(() => page.goto(stack.client));
      yield* fixture(() =>
        page.getByRole("button", { name: "Sign in as alice.test" }).click(),
      );
      yield* fixture(() =>
        page.locator('input[type="password"]').fill(stack.a.password),
      );
      yield* fixture(() =>
        page
          .getByRole("button", { name: /^(sign in|log in|continue|next)$/i })
          .click(),
      );
      yield* fixture(() =>
        page
          .getByRole("button", { name: /^(allow|authorize|accept|continue)$/i })
          .click(),
      );
      yield* fixture(() =>
        page.getByText("Signed in as alice.test", { exact: true }).waitFor(),
      );
      yield* fixture(() =>
        page.getByText("No indexed posts yet.", { exact: true }).waitFor(),
      );

      yield* mockTimelineReads(page, headers, receipt);
    }).pipe(runFixture(context)),
  );

  it("links the first visible read before the receipt and collects late spans for a failed Create", (context) =>
    Effect.gen(function* () {
      const { page, receipt, stack, headers, spans } = session;
      const text = "Visible in the timeline before the write receipt";
      yield* fixture(() => page.getByLabel("Post text").fill(text));
      yield* fixture(() =>
        page.getByRole("button", { name: "Publish post" }).click(),
      );
      yield* fixture(() =>
        page.getByRole("button", { name: "Load older posts" }).click(),
      );
      yield* fixture(() => page.getByText(text, { exact: true }).waitFor());
      expect(
        yield* fixture(() =>
          page.getByRole("button", { name: "Publishing…" }).isVisible(),
        ),
      ).toBe(true);

      yield* fixture(() => page.clock.fastForward(200));

      const receiptReleasedAt = yield* fixture(() =>
        page.evaluate(browserTimestamp),
      );

      yield* Deferred.succeed(receipt, undefined);
      yield* fixture(() =>
        page
          .getByText("Accepted by the PDS for alice.test.", { exact: true })
          .waitFor(),
      );

      const observed = () =>
        Option.getOrUndefined(
          Arr.findFirst(spans, ({ name }) => name === PostTraceSpan.observed),
        );

      yield* fixture(() => expect.poll(observed).toBeDefined());

      const observation = observed();

      const at = getAttribute(
        observation?.attributes ?? [],
        PostTraceObservedAt,
      );

      expect(Number(at?.doubleValue ?? at?.intValue)).toBeLessThan(
        receiptReleasedAt - 100,
      );

      const [match, ...earlier] = Arr.map(
        observation?.links ?? [],
        ({ attributes }) => getReadLink(attributes),
      );

      expect(match).toEqual({ trigger: "load-older", outcome: "match" });
      expect(earlier).toContainEqual({ trigger: "poll", outcome: "error" });
      expect(earlier).toContainEqual({ trigger: "poll", outcome: "miss" });
      expect(earlier.length).toBeLessThanOrEqual(PostTimelineReadLimit);

      yield* rejectWrites(page, headers);
      yield* fixture(() =>
        page.getByLabel("Post text").fill("Write rejected by the PDS"),
      );
      yield* fixture(() =>
        page.getByRole("button", { name: "Publish post" }).click(),
      );
      yield* fixture(() => page.getByRole("alert").waitFor());
      yield* fixture(() =>
        page.getByRole("button", { name: "View trace" }).click(),
      );
      yield* fixture(() =>
        page
          .getByRole("region", { name: "Activity" })
          .getByText("Create post failed", { exact: true })
          .waitFor(),
      );

      const failed = () =>
        Arr.some(
          spans,
          (span) =>
            span.name === PostTraceSpan.browser && span.status.code === 2,
        );

      yield* fixture(() => expect.poll(failed).toBe(true));

      yield* expectLatePdsSpan(page, stack.client);

      expect(
        Arr.filter(spans, ({ name }) => name === PostTraceSpan.observed),
      ).toHaveLength(1);
    }).pipe(Effect.scoped, runFixture(context)));
});
