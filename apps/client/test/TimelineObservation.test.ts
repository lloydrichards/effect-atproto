import {
  PostTimelineReadLimit,
  type PostTrace,
  PostTraceObservedAt,
  PostTraceSpan,
} from "@repo/domain/PostTrace";
import { Array as Arr, Effect, Option, Schema } from "effect";
import { chromium, type Page, type Route } from "playwright";
import { expect, it } from "vitest";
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
        const payload: unknown = yield* Effect.promise(() => request.json());
        const { resourceSpans } = yield* readExport(payload);

        for (const { scopeSpans } of resourceSpans)
          for (const { spans: exported } of scopeSpans) spans.push(...exported);

        return Response.json({});
      }).pipe(Effect.runPromise);
    },
  });

const mockTimelineReads = (
  page: Page,
  headers: Record<string, string>,
  receipt: Promise<void>,
) => {
  let committed = false;
  let headReads = 0;

  const fetchTimeline = (route: Route) => {
    if (!committed) return route.continue();

    const url = new URL(route.request().url());

    if (url.searchParams.has("cursor")) {
      url.searchParams.delete("cursor");

      return Effect.gen(function* () {
        const response = yield* Effect.promise(() =>
          route.fetch({ url: url.href }),
        );

        yield* Effect.promise(() => route.fulfill({ response }));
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
      const response = yield* Effect.promise(() => route.fetch());

      if (response.ok()) {
        committed = true;
        yield* Effect.promise(() => receipt);
      }

      yield* Effect.promise(() => route.fulfill({ response }));
    }).pipe(Effect.runPromise);

  return Effect.gen(function* () {
    yield* Effect.promise(() =>
      page.route("**/xrpc/com.example.appview.getTimeline*", fetchTimeline),
    );
    yield* Effect.promise(() => page.route(createRecord, fetchWrite));
  });
};

const expectLatePdsSpan = (page: Page, origin: string) =>
  Effect.gen(function* () {
    const activity = page.getByRole("region", { name: "Activity" });

    const traceId = yield* Effect.promise(() =>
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

    yield* Effect.promise(() =>
      page.route(origin + "/__telemetry/post/" + traceId, (route) =>
        route.fulfill({ json: { spans: includePds ? [root, pds] : [root] } }),
      ),
    );
    yield* Effect.promise(() =>
      activity.getByText("Inspect spans", { exact: true }).click(),
    );
    yield* Effect.promise(() =>
      activity.getByText(root.name, { exact: true }).waitFor(),
    );

    expect(
      yield* Effect.promise(() =>
        activity.getByText(pds.name, { exact: true }).count(),
      ),
    ).toBe(0);
    includePds = true;

    yield* Effect.promise(() =>
      activity.getByText(pds.name, { exact: true }).waitFor(),
    );
  });

it(
  "links the first visible read before the receipt and collects late spans for a failed Create",
  () =>
    Effect.gen(function* () {
      const spans: Array<ExportedSpan> = [];

      const collector = yield* Effect.acquireRelease(
        Effect.sync(() => startCollector(spans)),
        (server) => Effect.promise(() => server.stop(true)),
      );

      const stack = yield* Effect.acquireRelease(
        Effect.promise(() =>
          startStack("direct", {
            otlp: collector.url.origin,
            tempo: collector.url.origin,
          }),
        ),
        (running) => Effect.promise(() => running.stop()),
      );

      const browser = yield* Effect.acquireRelease(
        Effect.promise(() => chromium.launch()),
        (chromium) => Effect.promise(() => chromium.close()),
      );

      const receipt = Promise.withResolvers<void>();
      yield* Effect.addFinalizer(() => Effect.sync(() => receipt.resolve()));

      const page = yield* Effect.promise(() => browser.newPage());
      page.setDefaultTimeout(10_000);
      yield* Effect.promise(() => page.goto(stack.client));
      yield* Effect.promise(() =>
        page.getByRole("button", { name: "Sign in as alice.test" }).click(),
      );
      yield* Effect.promise(() =>
        page.locator('input[type="password"]').fill(stack.a.password),
      );
      yield* Effect.promise(() =>
        page
          .getByRole("button", { name: /^(sign in|log in|continue|next)$/i })
          .click(),
      );
      yield* Effect.promise(() =>
        page
          .getByRole("button", { name: /^(allow|authorize|accept|continue)$/i })
          .click(),
      );
      yield* Effect.promise(() =>
        page.getByText("Signed in as alice.test", { exact: true }).waitFor(),
      );
      yield* Effect.promise(() =>
        page.getByText("No indexed posts yet.", { exact: true }).waitFor(),
      );

      const headers = { "access-control-allow-origin": stack.client };
      yield* mockTimelineReads(page, headers, receipt.promise);

      const text = "Visible in the timeline before the write receipt";
      yield* Effect.promise(() => page.getByLabel("Post text").fill(text));
      yield* Effect.promise(() =>
        page.getByRole("button", { name: "Publish post" }).click(),
      );
      yield* Effect.promise(() =>
        page.getByRole("button", { name: "Load older posts" }).click(),
      );
      yield* Effect.promise(() =>
        page.getByText(text, { exact: true }).waitFor(),
      );
      expect(
        yield* Effect.promise(() =>
          page.getByRole("button", { name: "Publishing…" }).isVisible(),
        ),
      ).toBe(true);

      yield* Effect.sleep("200 millis");

      const receiptReleasedAt = yield* Effect.promise(() =>
        page.evaluate(() => performance.timeOrigin + performance.now()),
      );

      receipt.resolve();
      yield* Effect.promise(() =>
        page
          .getByText("Accepted by the PDS for alice.test.", { exact: true })
          .waitFor(),
      );

      const observed = () =>
        Option.getOrUndefined(
          Arr.findFirst(spans, ({ name }) => name === PostTraceSpan.observed),
        );

      yield* Effect.promise(() =>
        expect.poll(observed, { timeout: 8_000 }).toBeDefined(),
      );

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

      yield* Effect.promise(() => page.unroute(createRecord));
      yield* Effect.promise(() =>
        page.route(createRecord, (route) =>
          route.fulfill({
            status: 400,
            headers,
            json: { error: "InvalidRequest" },
          }),
        ),
      );
      yield* Effect.promise(() =>
        page.getByLabel("Post text").fill("Write rejected by the PDS"),
      );
      yield* Effect.promise(() =>
        page.getByRole("button", { name: "Publish post" }).click(),
      );
      yield* Effect.promise(() => page.getByRole("alert").waitFor());
      yield* Effect.promise(() =>
        page.getByRole("button", { name: "View trace" }).click(),
      );
      yield* Effect.promise(() =>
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

      yield* Effect.promise(() =>
        expect.poll(failed, { timeout: 8_000 }).toBe(true),
      );

      yield* expectLatePdsSpan(page, stack.client);

      expect(
        Arr.filter(spans, ({ name }) => name === PostTraceSpan.observed),
      ).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.runPromise),
  30_000,
);
