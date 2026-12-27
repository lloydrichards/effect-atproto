import {
  PostTrace,
  PostTraceCommit,
  PostTraceSpan,
} from "@repo/domain/PostTrace";
import {
  Array as Arr,
  Config,
  Effect,
  Exit,
  Option,
  Scope,
  Schema,
  String as Text,
} from "effect";
import {
  chromium,
  type Browser,
  type Locator,
  type Page,
  type Route,
} from "playwright";
import {
  afterAll,
  assert,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type TestContext,
} from "vitest";
import {
  expectSpan,
  fixture,
  openFixture,
  release,
  runFixture,
} from "./support/fixture";
import { pageWidth, viewportFits } from "./support/page";
import { buildViewer, startHttpsPreview, startStack } from "./support/stack";

const inViewport = (element: Element) => {
  const { top, bottom, left, width } = element.getBoundingClientRect();
  const center = left + width / 2;
  const doc = element.ownerDocument;

  // A sticky toolbar can cover the service name while leaving the track visible.
  return (
    top >= 0 &&
    bottom <= doc.documentElement.clientHeight &&
    element.contains(doc.elementFromPoint(center, top + 2)) &&
    element.contains(doc.elementFromPoint(center, bottom - 2))
  );
};

type Stack = Effect.Success<ReturnType<typeof startStack>>;

const launchBrowser = Effect.acquireRelease(
  fixture(() => chromium.launch()),
  (browser) => release(() => browser.close()),
);

const openStack = (
  context: TestContext,
  ...args: Parameters<typeof startStack>
) =>
  openFixture(
    context,
    Effect.all({ stack: startStack(...args), browser: launchBrowser }),
  );

type Account = Stack["a"];

function accountUrls(stack: Stack, account: Account) {
  const side = account === stack.a ? "a" : "b";

  return {
    pds: stack.preview
      ? stack.client + "/__preview/pds-" + side
      : account.source.origin,
    issuer: stack.preview
      ? stack.client + "/__preview/issuer-" + side
      : account.issuer,
    signInOrigin: stack.preview ? stack.client : account.issuer,
  };
}

async function signIn(page: Page, stack: Stack, account: Account) {
  const { handle, password } = account;
  const { issuer, pds, signInOrigin } = accountUrls(stack, account);

  const start = async () => {
    await page.getByRole("button", { name: handle, exact: true }).click();
    await page.getByRole("button", { name: "Sign in as " + handle }).click();
  };

  const [resolved, document, par] = await Effect.runPromise(
    Effect.all(
      [
        fixture(() =>
          page.waitForResponse(
            pds + "/xrpc/com.atproto.identity.resolveHandle?handle=" + handle,
          ),
        ),
        fixture(() => page.waitForResponse(pds + "/.well-known/did.json")),
        fixture(() =>
          page.waitForResponse(
            (response) =>
              response.url() === issuer + "/oauth/par" &&
              response.status() === 201,
          ),
        ),
        fixture(start),
      ],
      { concurrency: "unbounded" },
    ),
  );

  expect(resolved.ok()).toBe(true);
  expect(document.ok()).toBe(true);
  expect(par.status()).toBe(201);
  await page.waitForURL(
    (url) => url.origin === signInOrigin && url.pathname === "/oauth/authorize",
  );
  await page.locator('input[type="password"]').fill(password);
  await page
    .getByRole("button", { name: /^(sign in|log in|continue|next)$/i })
    .click();

  const [exchange] = await Effect.runPromise(
    Effect.all(
      [
        fixture(() =>
          page.waitForResponse(
            (response) =>
              response.url() === issuer + "/oauth/token" &&
              response.status() === 200,
          ),
        ),
        fixture(() =>
          page
            .getByRole("button", {
              name: /^(allow|authorize|accept|continue)$/i,
            })
            .click(),
        ),
      ],
      { concurrency: "unbounded" },
    ),
  );

  expect(exchange.ok()).toBe(true);
  await page.waitForURL(stack.client + "/");
  await page.getByText("Signed in as " + handle, { exact: true }).waitFor();
  expect(await page.locator('input[type="password"]').count()).toBe(0);
}

async function publish(
  page: Page,
  stack: Stack,
  account: Account,
  text: string,
) {
  await page.getByLabel("Post text").fill(text);

  const [response] = await Effect.runPromise(
    Effect.all(
      [
        fixture(() =>
          page.waitForResponse(
            (candidate) =>
              candidate.url() ===
                accountUrls(stack, account).pds +
                  "/xrpc/com.atproto.repo.createRecord" &&
              candidate.request().method() === "POST" &&
              candidate.status() === 200,
          ),
        ),
        fixture(() =>
          page.getByRole("button", { name: "Publish post" }).click(),
        ),
      ],
      { concurrency: "unbounded" },
    ),
  );

  expect(
    Text.startsWith(
      (await response.request().headerValue("authorization")) ?? "",
      "DPoP ",
    ),
  ).toBe(true);
  expect((await response.request().headerValue("dpop")) !== null).toBe(true);
  await page
    .getByText("Accepted by the PDS for " + account.handle + ".", {
      exact: true,
    })
    .waitFor();

  return response.request();
}

describe("read-only viewer", () => {
  const origin = "https://viewer.test";
  const timeline = origin + "/xrpc/com.example.appview.getTimeline*";
  const author = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";

  const post = {
    author,
    uri: "at://" + author + "/app.bsky.feed.post/example",
    createdAt: "2026-01-01T12:00:00.000Z",
    text: "Before the edit",
    cid: "initial-cid",
  };

  let page: Page;
  let browser: Browser;

  const setup = Effect.gen(function* () {
    const scope = yield* Scope.make();

    const { directory } = yield* Scope.provide(scope)(buildViewer).pipe(
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );

    return { scope, directory };
  });

  let viewer = Option.none<Effect.Success<typeof setup>>();

  afterAll(async () => {
    if (Option.isSome(viewer))
      await Effect.runPromise(Scope.close(viewer.value.scope, Exit.void));
  });

  beforeAll(async () => {
    browser = await chromium.launch();

    return () => browser.close();
  });

  beforeEach(async (context) => {
    // Only test hooks receive the cancellation signal. Share a successful build.
    const current = Option.isSome(viewer)
      ? viewer.value
      : await runFixture(context)(setup);

    viewer = Option.some(current);
    const { directory } = current;
    page = await browser.newPage({ viewport: { width: 375, height: 720 } });
    page.setDefaultTimeout(5000);
    await page.route(origin + "/", (route) =>
      route.fulfill({ path: directory + "/index.html" }),
    );
    await page.route(origin + "/assets/*", (route) =>
      route.fulfill({
        path: directory + new URL(route.request().url()).pathname,
      }),
    );

    return () => page.close();
  });

  it("keeps every service visible at double text size", async () => {
    await page.route(timeline, (route) =>
      route.fulfill({ json: { posts: [post] } }),
    );
    const session = await page.context().newCDPSession(page);
    await session.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
    await page.goto(origin);
    const flow = page.getByRole("group", { name: "Explore the post flow" });

    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 720 });
      expect(
        await flow.evaluate((group) => {
          const panel = group.getBoundingClientRect();

          return Array.from(group.querySelectorAll("button"), (button) => {
            const box = button.getBoundingClientRect();

            return box.left >= panel.left && box.right <= panel.right;
          });
        }),
      ).toEqual([true, true, true, true, true]);
      expect(await page.evaluate(pageWidth)).toBe(width);
    }

    await page.setViewportSize({ width: 320, height: 720 });
    await page.getByRole("button", { name: "Inspect spans" }).press("Enter");
    await page.locator("#recorded-trace:focus").waitFor();
    await page.keyboard.press("Tab");
    await page.locator("button:focus").getByText("Publish post").waitFor();
  });

  it("distinguishes the selected service in forced colors", async () => {
    await page.emulateMedia({ forcedColors: "active" });
    await page.route(timeline, (route) =>
      route.fulfill({ json: { posts: [] } }),
    );
    await page.goto(origin);
    await page.getByText("No indexed posts yet.").waitFor();
    await page.getByRole("button", { name: "AppView" }).press("Enter");
    await page.getByRole("link", { name: "Projection.ts" }).waitFor();
    await page.keyboard.press("Tab");

    const border = (name: string, pressed: boolean) =>
      page
        .getByRole("button", { name, pressed })
        .evaluate((button) => getComputedStyle(button).borderStyle);

    expect(await border("AppView", true)).not.toBe(
      await border("Relay", false),
    );

    const arrowheads = await page
      .locator(".flow-arrow, .flow-return")
      .evaluateAll((arrows) =>
        Array.from(arrows, (arrow) => {
          const tip = getComputedStyle(arrow, "::after");

          return (
            tip.clipPath !== "none" &&
            tip.backgroundColor !==
              getComputedStyle(arrow.parentElement ?? arrow).backgroundColor
          );
        }),
      );

    expect(arrowheads).toEqual([true, true, true, true]);
  });

  it("explores a bundled publish trace through the diagram without sending telemetry", async () => {
    const requests: Array<string> = [];

    page.on("request", (request) => {
      const url = new URL(request.url());

      if (
        request.method() !== "GET" ||
        url.origin !== origin ||
        !(
          url.pathname === "/" ||
          Text.startsWith(url.pathname, "/assets/") ||
          url.pathname === "/xrpc/com.example.appview.getTimeline"
        )
      )
        requests.push(request.url());
    });

    await page.route(timeline, (route) =>
      route.fulfill({ json: { posts: [post] } }),
    );
    await page.goto(origin);
    await page.getByText(post.text).waitFor();

    const diagram = page.getByRole("group", { name: "Explore the post flow" });
    const trace = page.getByRole("region", { name: "Recorded trace" });
    const steps = trace.getByRole("list", { name: "Post journey" });
    const verify = trace.getByRole("button", { name: /Verify and store/u });
    const read = trace.getByRole("button", { name: /Read timeline/u });

    await diagram
      .getByRole("button", { name: "Browser", pressed: true })
      .waitFor();
    await page.getByRole("button", { name: "Inspect spans" }).press("Enter");
    await steps.waitFor();
    expect(await steps.getByRole("listitem").count()).toBe(6);
    expect(await steps.getByRole("button").count()).toBe(5);
    expect(await trace.locator("input, select").count()).toBe(0);
    await steps.getByText("739 ms", { exact: true }).waitFor();
    await trace.getByText(/Visible in 913 ms/u).waitFor();
    await diagram.getByRole("button", { name: "Relay" }).press("Enter");
    await page.getByRole("link", { name: "Go to spans" }).press("Enter");
    await page.keyboard.press("Tab");
    await trace.locator("button:focus").getByText("Publish post").waitFor();
    expect(await verify.getAttribute("data-highlight")).toBe("true");
    expect(await read.getAttribute("data-highlight")).toBe("false");
    await verify.press("Enter");
    await trace.getByText(PostTraceSpan.relay, { exact: true }).waitFor();
    await trace.getByText("67 ms – 100 ms").waitFor();
    await trace.getByRole("link", { name: "Show in diagram" }).press("Enter");
    await page.keyboard.press("Tab");
    await diagram.locator("button:focus").getByText("Browser").waitFor();
    await read.click();
    await trace.getByText(PostTraceSpan.timeline, { exact: true }).waitFor();
    expect(await verify.getAttribute("aria-expanded")).toBe("false");
    await diagram
      .getByRole("button", { name: "Browser", pressed: true })
      .waitFor();
    await diagram.getByRole("button", { name: /Bob/u }).click();
    await page.getByText(/Bob publishes independently/u).waitFor();
    expect(await steps.getByRole("listitem").count()).toBe(6);
    expect(await read.getAttribute("aria-expanded")).toBe("false");
    await page.getByRole("button", { name: "Hide trace" }).click();
    expect(await trace.count()).toBe(0);
    expect(await page.getByText(post.text).isVisible()).toBe(true);
    expect(requests).toEqual([]);
  });

  const openReplay = (width: number, height: number, fontSize: number) =>
    page.clock
      .install()
      .then(() => page.emulateMedia({ reducedMotion: "reduce" }))
      .then(() => page.setViewportSize({ width, height }))
      .then(() => page.context().newCDPSession(page))
      .then((session) =>
        session.send("Page.setFontSizes", {
          fontSizes: { standard: fontSize },
        }),
      )
      .then(() =>
        page.route(timeline, (route) =>
          route.fulfill({ json: { posts: [post] } }),
        ),
      )
      .then(() => page.goto(origin))
      .then(() => page.getByText(post.text).waitFor())
      .then(() => page.getByRole("button", { name: "Replay" }).press("Enter"));

  describe.each([
    { width: 375, height: 720, fontSize: 16 },
    { width: 320, height: 720, fontSize: 32 },
    { width: 568, height: 320, fontSize: 32 },
    { width: 320, height: 250, fontSize: 32 },
  ])("$width × $height with $fontSize px text", (view) => {
    it("replays the six steps in the diagram and waterfall with reduced motion", async () => {
      await openReplay(view.width, view.height, view.fontSize);
      const replay = page.getByRole("button", { name: "Replay" });
      const stop = page.getByRole("button", { name: "Stop", exact: true });

      const diagram = page.getByRole("group", {
        name: "Explore the post flow",
      });

      const current = page.locator('[aria-current="step"]');

      for (const [service, action] of [
        ["Browser", "Publish post"],
        ["Alice", "Sign and save"],
        ["Relay", "Verify and store"],
        ["AppView", "Index post"],
        ["Browser", "Wait for next poll"],
        ["Browser", "Read timeline"],
      ] as const) {
        await current.getByText(action, { exact: true }).waitFor();
        await expect.poll(() => current.evaluate(inViewport)).toBe(true);
        expect(await stop.evaluate(inViewport)).toBe(true);
        expect(
          await stop.evaluate(
            (button) => button === button.ownerDocument.activeElement,
          ),
        ).toBe(true);

        if (action === "Wait for next poll")
          await page.getByText(/Waiting for the next poll took 81%/u).waitFor();

        await diagram
          .getByRole("button", { name: service, pressed: true })
          .waitFor();
        expect(
          await page.locator('.recording-row[data-highlight="true"]').count(),
        ).toBe(1);
        expect(
          await diagram.evaluate(
            (group) => group.getAnimations({ subtree: true }).length,
          ),
        ).toBe(0);
        await page.clock.fastForward(
          action === "Wait for next poll" ? 2400 : 1500,
        );
      }

      await replay.waitFor();
      expect(await current.count()).toBe(0);
      await expect.poll(() => replay.evaluate(inViewport)).toBe(true);
      expect(
        await replay.evaluate(
          (button) => button === button.ownerDocument.activeElement,
        ),
      ).toBe(true);
    });
  });

  const replayToRelay = (width: number, height: number) => {
    const current = page.locator('[aria-current="step"]');

    return openReplay(width, height, 32)
      .then(() => current.getByText("Publish post").waitFor())
      .then(() => page.clock.fastForward(1500))
      .then(() => current.getByText("Sign and save").waitFor())
      .then(() => page.clock.fastForward(1500))
      .then(() => current.getByText("Verify and store").waitFor())
      .then(() => expect.poll(() => current.evaluate(inViewport)).toBe(true));
  };

  it("keeps a focused span visible as playback advances past it", () => {
    const first = page.getByRole("button", { name: /Publish post/u });

    return (
      replayToRelay(667, 375)
        .then(() => page.keyboard.press("Tab"))
        .then(() => page.keyboard.press("Tab"))
        .then(() => expect.poll(() => first.evaluate(inViewport)).toBe(true))
        .then(() => page.clock.fastForward(1500))
        .then(() =>
          page
            .locator('[aria-current="step"]')
            .getByText("Index post")
            .waitFor(),
        )
        // Run the scheduled scroll before checking the focused row.
        .then(() => page.clock.runFor(32))
        .then(() => first.evaluate((button) => button.matches(":focus")))
        .then((focused) => expect(focused).toBe(true))
        .then(() => first.evaluate(inViewport))
        .then((visible) => expect(visible).toBe(true))
    );
  });

  it("keeps the trace toggle in view when collapsing during replay", () => {
    const toggle = page.getByRole("button", { name: "Inspect spans" });

    return replayToRelay(568, 320)
      .then(() => page.keyboard.press("Tab"))
      .then(() => page.keyboard.press("Enter"))
      .then(() => expect.poll(() => toggle.evaluate(inViewport)).toBe(true))
      .then(() => toggle.evaluate((button) => button.matches(":focus")))
      .then((focused) => expect(focused).toBe(true));
  });

  it("keeps the focused span visible when replay finishes", () => {
    const span = page.getByRole("button", { name: /Sign and save/u });

    return replayToRelay(390, 360)
      .then(() => page.keyboard.press("Tab"))
      .then(() => page.keyboard.press("Tab"))
      .then(() => page.keyboard.press("Tab"))
      .then(() => expect.poll(() => span.evaluate(inViewport)).toBe(true))
      .then(() => page.clock.runFor(8000))
      .then(() => page.getByRole("button", { name: "Replay" }).waitFor())
      .then(() => expect.poll(() => span.evaluate(inViewport)).toBe(true))
      .then(() => span.evaluate((button) => button.matches(":focus")))
      .then((focused) => expect(focused).toBe(true));
  });

  it("keeps the focused replay button visible after stopping in landscape", () => {
    const replay = page.getByRole("button", { name: "Replay" });

    return replayToRelay(568, 320)
      .then(() => page.keyboard.press("Enter"))
      .then(() => expect.poll(() => replay.evaluate(inViewport)).toBe(true))
      .then(() => replay.evaluate((button) => button.matches(":focus")))
      .then((focused) => expect(focused).toBe(true));
  });

  it("stops replay on demand or when exploring a service or span", async () => {
    await page.route(timeline, (route) =>
      route.fulfill({ json: { posts: [post] } }),
    );
    await page.goto(origin);
    await page.getByText(post.text).waitFor();

    const replay = page.getByRole("button", { name: "Replay" });
    const current = page.locator('[aria-current="step"]');

    await replay.click();
    await current.getByText("Sign and save").waitFor();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    expect(await current.count()).toBe(0);
    await replay.click();
    await current.getByText("Publish post").waitFor();
    await page.getByRole("button", { name: "Relay", exact: true }).click();
    await replay.waitFor();
    await replay.click();
    await page.getByRole("button", { name: /Index post/u }).click();
    await replay.waitFor();
    await page.getByText(PostTraceSpan.appview, { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "AppView", pressed: true })
      .waitFor();
    await replay.click();
    await page.getByRole("button", { name: "Hide trace" }).click();
    await replay.waitFor();
    expect(await page.getByRole("list", { name: "Post journey" }).count()).toBe(
      0,
    );
  });

  it("holds the open record without polling until the viewer resumes", async () => {
    let current = post;
    let reads = 0;
    await page.clock.install();
    await page.route(timeline, (route) => {
      reads++;

      return route.fulfill({ json: { posts: [current] } });
    });
    await page.goto(origin);
    await page.getByText("Inspect record").press("Enter");
    await page.getByText(post.cid).waitFor();
    await page.getByRole("button", { name: "Pause updates" }).click();
    const resume = page.getByRole("button", { name: "Resume updates" });
    await resume.waitFor();
    const before = reads;
    current = { ...post, text: "Edited while paused", cid: "new-cid" };
    await page.clock.fastForward(3000);
    expect(reads).toBe(before);
    expect(await page.getByText(post.cid).isVisible()).toBe(true);
    await resume.press("Enter");
    await page.getByText(current.text).waitFor();
    await page.getByText(current.cid).waitFor();
    expect(await page.getByText(post.cid).count()).toBe(0);
  });

  it("announces removal of the focused post and returns focus to the timeline", async () => {
    let removed = false;
    await page.route(timeline, (route) =>
      route.fulfill({ json: { posts: removed ? [] : [post] } }),
    );
    await page.goto(origin);
    await page.getByText("Inspect record").press("Enter");
    await page.getByText(post.cid).waitFor();
    removed = true;
    await page.getByText("No indexed posts yet.").waitFor();
    await page
      .getByRole("status")
      .filter({ hasText: /no longer in the timeline/u })
      .waitFor();
    expect(
      await page
        .getByRole("heading", { name: "AppView timeline" })
        .evaluate((element) => element === element.ownerDocument.activeElement),
    ).toBe(true);
  });

  it("keeps the record open and focused across failed polls, recovery and edits", async () => {
    await page.clock.install();
    let failed = false;
    let current = post;
    await page.route(timeline, (route) =>
      route.fulfill(failed ? { status: 502 } : { json: { posts: [current] } }),
    );
    await page.goto(origin);
    const article = page.getByRole("article", { name: "Alice post" });
    const summary = article.getByText("Inspect record");
    await summary.press("Enter");
    await article.getByText(post.cid).waitFor();

    const checkInspector = async () => {
      expect(
        await article.getByText(post.uri, { exact: true }).isVisible(),
      ).toBe(true);
      expect(
        await summary.evaluate(
          (element) => element === element.ownerDocument.activeElement,
        ),
      ).toBe(true);
    };

    failed = true;

    const retry = page.getByText(/Retrying/);

    await page.clock.fastForward(1000);
    await retry.waitFor();
    await checkInspector();
    failed = false;
    await page.clock.fastForward(1000);
    await retry.waitFor({ state: "hidden" });
    await checkInspector();
    current = { ...post, text: "After the edit", cid: "edited-cid" };
    await page.clock.fastForward(1000);
    await article.getByText(current.text).waitFor();
    await article.getByText(current.cid).waitFor();
    expect(await article.getByText(post.cid).count()).toBe(0);
    await checkInspector();
  });
});

const viewerTest = await Effect.runPromise(
  Config.String("DEMO_VIEWER_TEST").pipe(Config.withDefault("0")),
);

it.skipIf(viewerTest !== "1")(
  "hydrates the read-only Compose viewer behind HTTPS without initiating OAuth",
  async (context) => {
    const port = await Effect.runPromise(
      Config.Port("DEMO_PORT").pipe(Config.withDefault(18080)),
    );

    const { forwarder, browser } = await openFixture(
      context,
      Effect.all({
        forwarder: startHttpsPreview(port),
        browser: launchBrowser,
      }),
    );

    const origin = `https://localhost:${forwarder.port}`;

    const page = await browser.newPage({
      ignoreHTTPSErrors: true,
      viewport: { width: 375, height: 720 },
    });

    const errors: Array<string> = [];
    const origins = new Set<string>();

    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (entry) => {
      if (entry.type() === "error") errors.push(entry.text());
    });
    page.on("request", (request) => origins.add(new URL(request.url()).origin));

    const [firstRead] = await runFixture(context)(
      Effect.all(
        [
          fixture(() =>
            page.waitForResponse(
              (res) =>
                new URL(res.url()).pathname ===
                "/xrpc/com.example.appview.getTimeline",
            ),
          ),
          fixture(() => page.goto(origin)),
        ],
        { concurrency: "unbounded" },
      ),
    );

    expect(firstRead.status()).toBe(200);
    await page.getByRole("heading", { name: "AppView timeline" }).waitFor();
    await page
      .locator(".posts, .empty")
      .filter({ hasNotText: "Loading" })
      .waitFor();
    await page.getByRole("button", { name: "AppView" }).press("Enter");
    await page.getByRole("link", { name: "Projection.ts" }).waitFor();

    expect(
      await page.locator("textarea, input, .post-actions, .composer").count(),
    ).toBe(0);
    expect(await page.evaluate(viewportFits)).toBe(true);
    await page.getByRole("button", { name: "Inspect spans" }).click();
    await page.getByRole("button", { name: /Verify and store/u }).click();
    await page.getByText(PostTraceSpan.relay, { exact: true }).waitFor();
    expect(origins).toEqual(new Set([origin]));
    expect(errors).toEqual([]);
  },
);

function verifyPreviewOrigins(origins: Set<string>, stack: Stack) {
  expect(origins).toEqual(new Set([stack.client]));
}

async function verifyDeviceCookies(page: Page, stack: Stack) {
  const cookies = await page.context().cookies(stack.a.issuer);
  const aliceDevice = "pds-" + new URL(stack.a.issuer).port + "-dev-id";
  const bobDevice = "pds-" + new URL(stack.b.issuer).port + "-dev-id";

  expect(Arr.map(cookies, ({ name }) => name)).toEqual(
    expect.arrayContaining([aliceDevice, bobDevice]),
  );
}

// Indexing races the next poll. Advance one refresh at a time until the UI
// reflects the signed write, including the slower two-page timeline.
async function refreshUntil(page: Page, target: Locator, visible: boolean) {
  await expect
    .poll(async () => {
      await page.clock.fastForward(2000);

      return target.isVisible();
    })
    .toBe(visible);
}

describe.each(["direct", "forwarded", "https"] as const)(
  "%s browser OAuth",
  (mode) => {
    let page: Page;
    let stack: Stack;
    let origins: Set<string>;
    let timeline: Locator;
    const alicePost = "OAuth post from Alice";
    const bobPost = "OAuth post from Bob";

    beforeEach(async (context) => {
      const started = await openStack(context, mode);
      stack = started.stack;
      const { browser } = started;
      page = await browser.newPage({
        ignoreHTTPSErrors: mode === "https",
      });
      context.onTestFinished(() =>
        page.unrouteAll({ behavior: "ignoreErrors" }),
      );
    });

    beforeEach(async () => {
      origins = new Set<string>();
      page.on("request", (request) =>
        origins.add(new URL(request.url()).origin),
      );

      if (mode === "direct")
        await page.route(
          "**/xrpc/com.example.appview.getTimeline?*",
          (route) => {
            const url = new URL(route.request().url());

            url.searchParams.set("limit", "1");

            return route.continue({ url: url.href });
          },
        );

      await page.clock.install();

      // Hold the OAuth module until the first public read has rendered.
      const pending: Array<Route> = [];

      if (mode === "direct")
        await page.route(
          /oauth-client-browser.*[.]js/u,
          (route) => {
            pending.push(route);
          },
          { times: 1 },
        );

      await page.goto(stack.client, { waitUntil: "domcontentloaded" });
      await page.getByText("No indexed posts yet.").waitFor();

      expect(pending).toHaveLength(mode === "direct" ? 1 : 0);
      await pending[0]?.continue();

      expect(
        await page.getByRole("button", { name: "Publish post" }).count(),
      ).toBe(0);

      await signIn(page, stack, stack.a);
      await publish(page, stack, stack.a, alicePost);

      timeline = page.getByRole("region", { name: "AppView timeline" });
      await refreshUntil(
        page,
        timeline
          .getByRole("article", { name: stack.a.source.did + " post" })
          .getByText(alicePost, { exact: true }),
        true,
      );
      await signIn(page, stack, stack.b);
    });

    it.runIf(mode === "forwarded")(
      "leaves an accepted write unconfirmed when its receipt lacks a DPoP nonce",
      (context) =>
        runFixture(context)(
          Effect.gen(function* () {
            const { pds } = accountUrls(stack, stack.b);
            const writePath = pds + "/xrpc/com.atproto.repo.createRecord";
            let accepted = 0;

            const omitNonce = (route: Route) =>
              route.fetch().then((response) => {
                if (!response.ok()) return route.fulfill({ response });

                accepted++;

                return route.fulfill({
                  response,
                  headers: { ...response.headers(), "dpop-nonce": "" },
                });
              });

            yield* fixture(() => page.route(writePath, omitNonce));
            yield* fixture(() => page.getByLabel("Post text").fill(bobPost));
            yield* fixture(() =>
              page.getByRole("button", { name: "Publish post" }).click(),
            );
            yield* fixture(() =>
              page.getByText(/write could not be confirmed/).waitFor(),
            );
            const post = timeline.getByText(bobPost, { exact: true });
            yield* fixture(() => refreshUntil(page, post, true));
            expect(accepted).toBe(1);
          }),
        ),
    );

    it("uses both PDSes and restores the author to edit and delete on the combined timeline", async () => {
      await publish(page, stack, stack.b, bobPost);
      await refreshUntil(
        page,
        timeline
          .getByRole("article", { name: stack.b.source.did + " post" })
          .getByText(bobPost, { exact: true }),
        true,
      );

      const older = timeline.getByRole("button", {
        name: "Load older posts",
      });

      expect(await timeline.getByText(alicePost, { exact: true }).count()).toBe(
        mode === "direct" ? 0 : 1,
      );

      if (mode === "direct") {
        await older.click();
        await timeline.getByText(alicePost, { exact: true }).waitFor();
        await older.waitFor({ state: "hidden" });
      }

      expect(await timeline.getByRole("article").count()).toBe(2);

      if (stack.preview) verifyPreviewOrigins(origins, stack);
      else {
        await verifyDeviceCookies(page, stack);

        // Switch accounts and edit at double text size on a narrow phone.
        const session = await page.context().newCDPSession(page);
        await session.send("Page.setFontSizes", {
          fontSizes: { standard: 32 },
        });
        await page.setViewportSize({ width: 320, height: 720 });
      }

      const picker = page.getByRole("group", { name: "Publish as" });

      expect(
        await picker.evaluate((group) => {
          const panel = group.getBoundingClientRect();

          return Array.from(group.querySelectorAll("button"), (button) => {
            const box = button.getBoundingClientRect();

            return (
              box.left >= panel.left &&
              box.right <= panel.right &&
              button.scrollWidth <= button.clientWidth
            );
          });
        }),
      ).toEqual([true, true]);
      expect(await page.evaluate(viewportFits)).toBe(true);

      await page
        .getByRole("button", { name: stack.a.handle, exact: true })
        .click();
      await page
        .getByText("Signed in as " + stack.a.handle, { exact: true })
        .waitFor();

      await page.reload();
      await page
        .getByText("Signed in as " + stack.a.handle, { exact: true })
        .waitFor();
      await timeline.getByText(bobPost, { exact: true }).waitFor();

      if (mode === "direct") {
        await older.click();
        await timeline.getByText(alicePost, { exact: true }).waitFor();
      }

      expect(await timeline.getByRole("article").count()).toBe(2);

      const alice = timeline
        .getByRole("article", { name: stack.a.source.did + " post" })
        .filter({ hasText: alicePost });

      const bob = timeline
        .getByRole("article", { name: stack.b.source.did + " post" })
        .filter({ hasText: bobPost });

      expect(await bob.getByRole("button", { name: "Edit post" }).count()).toBe(
        0,
      );
      const createdAt = await alice.locator("time").getAttribute("datetime");

      await alice.getByRole("button", { name: "Edit post" }).click();
      await alice.getByLabel("Edit post text").fill("Edited by Alice");
      expect(await page.evaluate(viewportFits)).toBe(true);
      const { pds } = accountUrls(stack, stack.a);

      const [put] = await Effect.runPromise(
        Effect.all(
          [
            fixture(() =>
              page.waitForResponse(
                (response) =>
                  response.url() === pds + "/xrpc/com.atproto.repo.putRecord" &&
                  response.request().method() === "POST",
              ),
            ),
            fixture(() =>
              alice.getByRole("button", { name: "Save edit" }).click(),
            ),
          ],
          { concurrency: "unbounded" },
        ),
      );

      expect(put.status()).toBe(200);
      expect(await put.request().headerValue("dpop")).toEqual(
        expect.any(String),
      );

      const edited = timeline
        .getByRole("article", { name: stack.a.source.did + " post" })
        .filter({ hasText: "Edited by Alice" });

      await refreshUntil(page, edited, true);
      expect(await edited.locator("time").getAttribute("datetime")).toBe(
        createdAt,
      );
      await alice.waitFor({ state: "hidden" });

      await edited.getByRole("button", { name: "Delete post" }).click();

      const [deleted] = await Effect.runPromise(
        Effect.all(
          [
            fixture(() =>
              page.waitForResponse(
                (response) =>
                  response.url() ===
                    pds + "/xrpc/com.atproto.repo.deleteRecord" &&
                  response.request().method() === "POST",
              ),
            ),
            fixture(() =>
              edited.getByRole("button", { name: "Confirm delete" }).click(),
            ),
          ],
          { concurrency: "unbounded" },
        ),
      );

      expect(deleted.status()).toBe(200);
      expect(await deleted.request().headerValue("dpop")).toEqual(
        expect.any(String),
      );
      await refreshUntil(page, edited, false);
      await bob.waitFor();
      expect(await bob.count()).toBe(1);
    });
  },
);

const telemetry = await Effect.runPromise(
  Config.all({
    enabled: Config.String("POST_TRACE_TEST").pipe(Config.withDefault("")),
    otlp: Config.String("POST_TRACE_OTLP_ORIGIN").pipe(
      Config.withDefault("http://127.0.0.1:4318"),
    ),
    tempo: Config.String("POST_TRACE_TEMPO_ORIGIN").pipe(
      Config.withDefault("http://127.0.0.1:3200"),
    ),
  }),
);

async function publishedTrace(
  page: Page,
  stack: Stack,
  account: Account,
  text: string,
) {
  const request = await publish(page, stack, account, text);
  const parent = await request.headerValue("traceparent");
  const traceId = Text.split(parent ?? "", "-")[1];

  assert.isDefined(traceId);
  expect(traceId).toMatch(/^[a-f0-9]{32}$/u);

  return traceId;
}

async function publishWithDelayedReceipt(
  page: Page,
  stack: Stack,
  account: Account,
  text: string,
) {
  const writePath =
    accountUrls(stack, account).pds + "/xrpc/com.atproto.repo.createRecord";

  await page.route(writePath, async (route) => {
    const response = await route.fetch();

    if (response.ok()) {
      const first = await firstRead;
      await page
        .getByRole("region", { name: "AppView timeline" })
        .getByText(text, { exact: true })
        .waitFor();
      // Keep the receipt pending until a second read has returned the same post.
      await page.waitForResponse(
        async (later) =>
          later.url() === first.url() &&
          later.ok() &&
          Text.includes(await later.text(), text),
      );
    }

    await route.fulfill({ response });
  });

  const firstRead = page.waitForResponse(async (response) => {
    if (
      response.request().method() !== "GET" ||
      !Text.endsWith(
        new URL(response.url()).pathname,
        "/xrpc/com.example.appview.getTimeline",
      ) ||
      !response.ok()
    )
      return false;

    return Text.includes(await response.text(), text);
  });

  // Observe both operations immediately, even if the click fails before a write.
  const [first, traceId] = await Effect.runPromise(
    Effect.all(
      [
        fixture(() => firstRead),
        fixture(() => publishedTrace(page, stack, account, text)),
      ],
      { concurrency: "unbounded" },
    ),
  );

  const parent = await first.request().headerValue("traceparent");

  const firstReadTraceId = Text.split(parent ?? "", "-")[1];
  expect(firstReadTraceId).toMatch(/^[a-f0-9]{32}$/u);

  // On failure the fixture must still own the pending handler during teardown.
  await page.unroute(writePath);

  return { traceId, firstReadTraceId };
}

async function verifyTraceReceipt(
  page: Page,
  stack: Stack,
  account: Account,
  firstId: string,
) {
  const activity = page.getByRole("region", { name: "Activity" });

  const history = activity
    .getByRole("group", { name: "Recent Create post actions" })
    .getByRole("button");

  await history.first().click();

  const secondId = await publishedTrace(
    page,
    stack,
    account,
    "Another post from " + account.handle,
  );

  expect(secondId).not.toBe(firstId);
  expect(await activity.locator(".trace-id code").textContent()).toBe(firstId);

  await page.getByRole("button", { name: "View trace" }).press("Enter");

  const heading = activity.getByRole("heading", { name: "Activity" });

  await expect
    .poll(() =>
      heading.evaluate(
        (element) => element === element.ownerDocument.activeElement,
      ),
    )
    .toBe(true);
  await expect
    .poll(() => activity.locator(".trace-id code").textContent())
    .toBe(secondId);
  await history.nth(1).click();
  await expect
    .poll(() => activity.locator(".trace-id code").textContent())
    .toBe(firstId);
}

async function verifySpanFilters(activity: Locator) {
  const filters = activity.getByRole("group", { name: "Span filters" });
  const search = filters.getByRole("searchbox", { name: "Search spans" });
  const service = filters.getByRole("combobox", { name: "Service" });
  const errors = filters.getByRole("button", { name: "Errors only" });
  const clear = filters.getByRole("button", { name: "Clear filters" });
  const ruler = activity.getByRole("group", { name: "Time ruler" });
  const axis = ruler.locator(".trace-axis span");
  const fullTicks = await axis.allTextContents();

  await activity.getByText("Publish trace", { exact: true }).click();
  await search.fill("RELAY.VERIFYCOMMIT");
  await expect
    .poll(() => filters.getByRole("status").textContent())
    .toMatch(/^1 match · \d+ ancestors?$/u);
  await activity
    .locator('[data-filter-result="match"]')
    .getByText("Relay.verifyCommit", { exact: true })
    .waitFor();
  await activity
    .locator('[data-filter-result="ancestor"]')
    .getByText(PostTraceSpan.relay, { exact: true })
    .waitFor();
  expect(
    await activity
      .getByRole("heading", { name: "Linked timeline read" })
      .count(),
  ).toBe(0);
  expect(await axis.allTextContents()).toEqual(fullTicks);

  await clear.click();
  expect(
    await search.evaluate(
      (input) => input === input.ownerDocument.activeElement,
    ),
  ).toBe(true);
  await ruler.getByRole("button", { name: "Zoom to timeline read" }).click();

  const zoomTicks = await axis.allTextContents();

  await service.selectOption("appview");
  await errors.click();

  const match = activity.locator('[data-filter-result="match"]');
  const ancestors = activity.locator('[data-filter-result="ancestor"]');

  await match.getByText("AppViewStore.timeline", { exact: true }).waitFor();
  await ancestors.getByText(PostTraceSpan.timeline, { exact: true }).waitFor();
  expect(await match.count()).toBe(1);
  expect(await axis.allTextContents()).toEqual(zoomTicks);

  await ancestors
    .getByRole("button", { name: /AppView\.getTimeline/u })
    .click();
  await activity
    .getByRole("region", { name: "Span inspector" })
    .getByText("AppView.getTimeline", { exact: true })
    .waitFor();
  await search.fill("no-such-span");
  await activity
    .getByText("No spans in the linked read match these filters.", {
      exact: true,
    })
    .waitFor();
  expect(
    await activity
      .getByRole("region", { name: "Span inspector" })
      .getByText("AppView.getTimeline", { exact: true })
      .count(),
  ).toBe(0);

  await clear.click();
  expect(await service.inputValue()).toBe("");
  expect(await errors.getAttribute("aria-pressed")).toBe("false");
  await ruler.getByRole("button", { name: "Reset zoom" }).click();
  expect(await axis.allTextContents()).toEqual(fullTicks);

  await search.fill("/XRPC/COM.EXAMPLE.APPVIEW.GETTIMELINE");
  await match.getByRole("button", { name: /AppView GET/u }).waitFor();
  await clear.click();
}

function verifyCommitHandoffs(spans: PostTrace["spans"]) {
  const named = (name: string) =>
    expectSpan(Arr.findFirst(spans, (span) => span.name === name));

  const pds = named(PostTraceSpan.pds);
  const relay = named(PostTraceSpan.relay);
  const commit = pds.attributes?.[PostTraceCommit];

  expect(commit).toBeTruthy();
  expect(named("PdsRepository.sendCommit")).toMatchObject({
    parentSpanId: pds.id,
    attributes: { [PostTraceCommit]: commit },
  });
  expect(named("Relay.receiveCommit")).toMatchObject({
    parentSpanId: pds.id,
    attributes: { [PostTraceCommit]: commit },
  });
  const increment = named("Relay.verifyIncrement");

  expect(increment.parentSpanId).toBe(relay.id);
  expect(named("Relay.verifyCommit").parentSpanId).toBe(increment.id);
  expect(named("RelayStore.sendCommit")).toMatchObject({
    parentSpanId: relay.id,
    attributes: { [PostTraceCommit]: commit },
  });
  expect(named("AppView.receiveCommit")).toMatchObject({
    parentSpanId: relay.id,
    attributes: { [PostTraceCommit]: commit },
  });

  const byId = (id?: string) =>
    expectSpan(Arr.findFirst(spans, (span) => span.id === id));

  const protect = byId(pds.parentSpanId);
  const request = byId(protect.parentSpanId);
  const attempt = byId(request.parentSpanId);

  expect(protect.name).toBe("RequireAccount.protect");
  expect(request.name).toBe("POST");
  expect(attempt).toMatchObject({
    service: "browser",
    name: "BrowserLogin.requestAttempt",
  });

  const challenged = Arr.some(
    spans,
    (span) =>
      span.name === "Pds.verifyOAuth" &&
      span.attributes?.["atproto.auth.challenge"] === "nonce_required",
  );

  const responded = Arr.some(
    spans,
    (span) =>
      span.name === "BrowserLogin.requestAttempt" &&
      span.attributes?.["atproto.auth.challenge"] === "nonce_required",
  );

  expect(challenged && !responded).toBe(false);
}

function verifyDelayedRead(
  trace: PostTrace,
  firstReadTraceId: PostTrace["timelineTraceId"],
  publishDuration: number,
) {
  expect(firstReadTraceId).toBeDefined();
  expect(trace.timelineTraceId).toBe(firstReadTraceId);
  expect(trace.observedAtMs).toBeLessThan(publishDuration);
  expect(trace.timelineReads?.[0]).toEqual({
    traceId: firstReadTraceId,
    trigger: "poll",
    outcome: "match",
  });
}

describe.skipIf(telemetry.enabled !== "1").each(["direct", "https"] as const)(
  "%s live telemetry",
  (mode) => {
    let stack: Stack;
    let page: Page;
    let account: Account;

    beforeEach(async (context) => {
      const started = await openStack(context, mode, telemetry);
      stack = started.stack;
      const { browser } = started;
      page = await browser.newPage({
        ignoreHTTPSErrors: mode === "https",
        viewport:
          mode === "https"
            ? { width: 390, height: 844 }
            : { width: 1280, height: 900 },
      });
      context.onTestFinished(() =>
        page.unrouteAll({ behavior: "ignoreErrors" }),
      );

      account = mode === "direct" ? stack.a : stack.b;

      await page.goto(stack.client);
      await signIn(page, stack, account);
    });

    let receipt: Awaited<ReturnType<typeof publishWithDelayedReceipt>>;
    let text: string;
    let activity: Locator;
    const traceRoute = "**/__telemetry/post/*";

    beforeEach(async () => {
      text = "Trace test post for " + account.handle;
      activity = page.getByRole("region", { name: "Activity" });

      await page.route(traceRoute, (route) => route.fulfill({ status: 503 }));

      receipt =
        mode === "direct"
          ? await publishWithDelayedReceipt(page, stack, account, text)
          : {
              traceId: await publishedTrace(page, stack, account, text),
              firstReadTraceId: undefined,
            };
    });

    it("shows a live Create post waterfall after the trace reader recovers", async () => {
      const { traceId, firstReadTraceId } = receipt;
      await activity
        .getByText("Trace reader unavailable. Retrying…", { exact: true })
        .waitFor();
      await page.unroute(traceRoute);

      let withheldIndex = false;
      await page.route(traceRoute, async (route) => {
        const response = await route.fetch();

        if (!response.ok()) return route.fulfill({ response });

        const trace = await Effect.runPromise(
          Schema.decodeEffect(Schema.fromJsonString(PostTrace))(
            await response.text(),
          ),
        );

        const haveRead = Arr.some(
          trace.spans,
          (span) => span.name === "AppViewStore.timeline",
        );

        const haveIndex = Arr.some(
          trace.spans,
          (span) => span.name === "AppViewStore.apply",
        );

        const withhold = !withheldIndex && haveRead && haveIndex;

        withheldIndex ||= withhold;

        return route.fulfill({
          response,
          json: {
            ...trace,
            spans: Arr.map(
              Arr.filter(
                trace.spans,
                (span) => !withhold || span.name !== "AppViewStore.apply",
              ),
              (span) =>
                span.name === "AppViewStore.timeline"
                  ? { ...span, status: "error" }
                  : span,
            ),
          },
        });
      });

      await activity.getByText(/^[\d.]+ (?:µs|ms|s) to visibility$/u).waitFor();
      await activity.getByText("Inspect spans", { exact: true }).click();
      await activity.getByText("Critical path", { exact: true }).waitFor();
      expect(withheldIndex).toBe(true);
      await activity.getByText(PostTraceSpan.pds, { exact: true }).waitFor();
      await activity.getByText("Relay.verifyCommit", { exact: true }).waitFor();
      await activity
        .getByText("AppView.projectPosts", { exact: true })
        .waitFor();
      await activity
        .getByText(PostTraceSpan.observed, { exact: true })
        .waitFor();
      await activity
        .getByRole("heading", { name: "Linked timeline read" })
        .waitFor();

      const store = activity.getByRole("button", {
        name: /AppViewStore\.timeline/u,
      });

      await store.waitFor();

      const ruler = activity.locator(".trace-ruler");
      const axis = ruler.locator(".trace-axis span");
      const fullTicks = await axis.allTextContents();

      await ruler.evaluate((element) =>
        element.ownerDocument.defaultView?.scrollBy(
          0,
          element.getBoundingClientRect().top + 160,
        ),
      );
      expect((await ruler.boundingBox())?.y).toBeCloseTo(0, 0);

      const midpoint = await axis.nth(1).boundingBox();

      const firstTrack = await activity
        .locator(".trace-track")
        .first()
        .boundingBox();

      expect(midpoint && midpoint.x + midpoint.width / 2).toBeCloseTo(
        firstTrack ? firstTrack.x + firstTrack.width / 2 : Infinity,
        0,
      );

      await ruler
        .getByRole("button", { name: "Zoom to timeline read" })
        .click();
      expect(
        await activity.getByText(PostTraceSpan.pds, { exact: true }).count(),
      ).toBe(0);
      expect(await axis.allTextContents()).not.toEqual(fullTicks);
      expect(await axis.first().textContent()).toMatch(/^-?\d+(\.\d+)? ms$/u);
      expect(
        await axis.evaluateAll((ticks) => {
          let previousRight = -Infinity;

          for (const tick of ticks) {
            const { left, right } = tick.getBoundingClientRect();

            if (left < previousRight) return false;

            previousRight = right;
          }

          return true;
        }),
      ).toBe(true);

      await store.click();

      const inspector = activity.getByRole("region", {
        name: "Span inspector",
      });

      await inspector.getByText("Parent span ID", { exact: true }).waitFor();
      await inspector
        .getByText("AppViewStore.timeline", { exact: true })
        .waitFor();
      expect(
        await store.evaluate((element) =>
          Number(element.closest("li")?.getAttribute("data-depth")),
        ),
      ).toBeGreaterThan(0);

      await ruler.getByRole("button", { name: "Reset zoom" }).click();
      await activity.getByText(PostTraceSpan.pds, { exact: true }).waitFor();
      expect(await axis.allTextContents()).toEqual(fullTicks);
      await inspector
        .getByRole("button", { name: "Close span inspector" })
        .click();
      expect(
        await store.evaluate(
          (element) => element === element.ownerDocument.activeElement,
        ),
      ).toBe(true);
      await activity
        .getByText(/^Starts at /)
        .first()
        .waitFor();
      expect(await activity.locator(".trace-id code").textContent()).toBe(
        traceId,
      );

      const response = await page.request.get(
        stack.client + "/__telemetry/post/" + traceId,
      );

      expect(response.ok()).toBe(true);

      const body = await response.text();

      const trace = await Effect.runPromise(
        Schema.decodeEffect(Schema.fromJsonString(PostTrace))(body),
      );

      const { spans, timelineTraceId } = trace;

      expect(body).not.toContain(text);
      expect(spans).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            service: "browser",
            name: PostTraceSpan.browser,
            startMs: 0,
          }),
          expect.objectContaining({
            service: mode === "direct" ? "pds-a" : "pds-b",
            name: PostTraceSpan.pds,
          }),
          expect.objectContaining({
            service: "relay",
            name: PostTraceSpan.relay,
          }),
          expect.objectContaining({
            service: "appview",
            name: PostTraceSpan.appview,
          }),
        ]),
      );
      expect(Arr.every(spans, (span) => span.durationMs >= 0)).toBe(true);

      const spanNamed = (name: string) =>
        expectSpan(Arr.findFirst(spans, (span) => span.name === name));

      const relaySpan = spanNamed(PostTraceSpan.relay);
      const appviewSpan = spanNamed(PostTraceSpan.appview);
      const observedSpan = spanNamed(PostTraceSpan.observed);

      const readSpan = spanNamed(PostTraceSpan.timeline);
      const timelineHandler = spanNamed("AppView.getTimeline");

      const readRequest = expectSpan(
        Arr.findFirst(
          spans,
          (span) =>
            span.traceId === timelineTraceId &&
            span.service === "browser" &&
            span.name === "GET",
        ),
      );

      const serverRequest = expectSpan(
        Arr.findFirst(
          spans,
          (span) =>
            span.traceId === timelineTraceId &&
            span.service === "appview" &&
            span.name === "GET",
        ),
      );

      expect(timelineTraceId).toBe(readSpan.traceId);

      if (mode === "direct")
        verifyDelayedRead(
          trace,
          firstReadTraceId,
          spanNamed(PostTraceSpan.browser).durationMs,
        );

      expect(timelineTraceId).not.toBe(traceId);
      expect(serverRequest.parentSpanId).toBe(readRequest.id);

      expect(timelineHandler.traceId).toBe(timelineTraceId);
      expect(spanNamed("AppViewStore.timeline").parentSpanId).toBe(
        timelineHandler.id,
      );
      expect(readSpan.startMs).toBeLessThan(observedSpan.startMs);
      expect(
        Arr.every(
          spans,
          (span) =>
            span.traceId === traceId || span.traceId === timelineTraceId,
        ),
      ).toBe(true);
      expect(relaySpan.parentSpanId).toBe(spanNamed(PostTraceSpan.pds).id);
      expect(appviewSpan.parentSpanId).toBe(relaySpan.id);
      expect(observedSpan).toMatchObject({
        service: "browser",
        parentSpanId: spanNamed(PostTraceSpan.browser).id,
      });
      expect(observedSpan.startMs).toBeGreaterThan(appviewSpan.startMs);
      verifyCommitHandoffs(spans);

      await activity.getByText("Critical path", { exact: true }).click();

      const intervals = activity.getByRole("list", {
        name: "Critical path intervals",
      });

      const applied = spanNamed("AppViewStore.apply");
      const wait = readSpan.startMs - (applied.startMs + applied.durationMs);

      await intervals.getByText("AppView indexing", { exact: true }).waitFor();
      expect(
        await intervals
          .getByText("Wait for matching timeline poll", { exact: true })
          .count(),
      ).toBe(wait > 0 ? 1 : 0);
      await intervals
        .getByText("Matching timeline read", { exact: true })
        .waitFor();
      await activity.getByText("Critical path", { exact: true }).click();

      await verifySpanFilters(activity);

      if (mode === "direct")
        await verifyTraceReceipt(page, stack, account, traceId);

      await page.unrouteAll({ behavior: "wait" });
    });
  },
);
