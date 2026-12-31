import { expect, test } from "playwright/test";

const feedUrl = "/docs/tutorials/feed";
const appView = "https://public.api.bsky.app/**";

const post = {
  uri: "at://did:web:bird.example/app.bsky.feed.post/3ki5l7q2tr22b",
  cid: "bafyreidct2xaz5tzmjwoon6sgvkaagihkj6kap2n445xph6ormjmx2tzga",
  record: { text: "Bluebird at the feeder." },
};

test("the primary link presses into its shadow and stays still with reduced motion", ({
  page,
}) => {
  const action = page.getByRole("link", { name: "How AT Protocol works" });

  return page
    .emulateMedia({ reducedMotion: "no-preference" })
    .then(() => page.goto("/"))
    .then(() => expect(action).not.toHaveCSS("box-shadow", "none"))
    .then(() => action.hover())
    .then(() => expect(action).toHaveCSS("translate", "4px 4px"))
    .then(() => expect(action).toHaveCSS("box-shadow", "none"))
    .then(() => page.emulateMedia({ reducedMotion: "reduce" }))
    .then(() => expect(action).toHaveCSS("translate", "none"))
    .then(() => expect(action).toHaveCSS("box-shadow", "none"))
    .then(() => expect(action).toHaveCSS("transition-duration", "0s"));
});

test("the homepage header wraps at tablet widths with enlarged text", ({
  page,
}) => {
  const header = page.getByRole("banner");
  const theme = header.getByRole("button", { name: "Dark mode" });

  return page
    .setViewportSize({ width: 769, height: 800 })
    .then(() => page.goto("/"))
    .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
    .then(() =>
      expect(header.locator(".wordmark img")).toBeInViewport({ ratio: 1 }),
    )
    .then(() => expect(theme).toBeInViewport({ ratio: 1 }))
    .then(() => header.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .then((fits) => expect(fits).toBe(true))
    .then(() => page.setViewportSize({ width: 875, height: 800 }))
    .then(() => expect(theme).toBeInViewport({ ratio: 1 }));
});

test("the query tutorial keeps its heading line count when the preloaded font arrives", ({
  page,
}) => {
  const heading = page.locator("article h1");
  const preload = page.locator('link[rel="preload"][as="font"]');
  const requests: Array<string> = [];
  let fallbackLines = 0;

  const lines = () =>
    heading.evaluate((el) =>
      Math.round(
        el.getBoundingClientRect().height /
          parseFloat(getComputedStyle(el).lineHeight),
      ),
    );

  return page
    .setViewportSize({ width: 1440, height: 900 })
    .then(() =>
      page.route("**/inter-latin-wght-normal*.woff2", (route) => {
        requests.push(route.request().url());

        // Hold the response until layout has used the fallback face.
        return page
          .waitForLoadState("domcontentloaded")
          .then(lines)
          .then((count) => {
            fallbackLines = count;

            return route.continue();
          });
      }),
    )
    .then(() => page.goto("/docs/tutorials/serve-query"))
    .then(() =>
      heading.evaluate((el) =>
        el.ownerDocument.fonts.ready.then((fonts) =>
          fonts.check('810 1em "Inter Variable"'),
        ),
      ),
    )
    .then((loaded) => expect(loaded).toBe(true))
    .then(lines)
    .then((count) => expect(count).toBe(fallbackLines))
    .then(() => expect(preload).toHaveCount(1))
    .then(() => preload.evaluate((el: HTMLLinkElement) => el.href))
    .then((href) => expect(requests).toEqual([href]));
});

test("sidebar hints describe the control and dismiss without moving focus", ({
  page,
}) => {
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  const hint = page.getByRole("tooltip");

  return page
    .goto("/docs")
    .then(() => toggle.hover())
    .then(() => expect(toggle).toHaveCSS("translate", "4px 4px"))
    .then(() => expect(hint).toHaveText("Hide sidebar"))
    .then(() => expect(toggle).toHaveAccessibleDescription("Hide sidebar"))
    .then(() => toggle.focus())
    .then(() => page.keyboard.press("Escape"))
    .then(() => expect(hint).toBeHidden())
    .then(() => expect(toggle).toBeFocused());
});

test("guide tables are named by section and scroll within the article", ({
  page,
}) => {
  const name = "Diagnose other failures";
  const group = page.getByRole("group", { name });

  return page
    .setViewportSize({ width: 320, height: 720 })
    .then(() => page.goto("/docs/how-to/xrpc-errors"))
    .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
    .then(() =>
      expect(
        page.getByRole("table", { name: "Catch the declared error" }),
      ).toBeVisible(),
    )
    .then(() => expect(group.getByRole("table", { name })).toBeVisible())
    .then(() => group.press("ArrowRight"))
    .then(() =>
      expect
        .poll(() => group.evaluate((el) => el.scrollLeft))
        .toBeGreaterThan(0),
    )
    .then(() => page.locator("html").evaluate((root) => root.scrollWidth))
    .then((width) => expect(width).toBeLessThanOrEqual(320));
});

test("the compact toolbar links directly to the API catalog at double text size", ({
  page,
}) => {
  const toolbar = page.locator(".docs-toolbar");
  const shortcut = toolbar.getByRole("link", { name: "API reference" });

  return page
    .setViewportSize({ width: 320, height: 720 })
    .then(() => page.goto("/docs"))
    .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
    .then(() => expect(shortcut).toBeInViewport())
    .then(() => toolbar.evaluate((bar) => bar.scrollWidth <= bar.clientWidth))
    .then((fits) => expect(fits).toBe(true))
    .then(() => shortcut.press("Enter"))
    .then(() => expect(page.getByRole("searchbox")).toBeVisible());
});

test("the API index finds a service operation and opens its signature", ({
  page,
}) => {
  const search = page.getByRole("searchbox");

  return page
    .goto("/")
    .then(() =>
      page.getByRole("link", { name: "API reference" }).first().click(),
    )
    .then(() => search.fill("unknown.module"))
    .then(() => expect(page.getByRole("status")).toContainText("No results"))
    .then(() => page.getByRole("button", { name: "Repo.getRecord" }).click())
    .then(() => expect(search).toBeFocused())
    .then(() => expect(search).toHaveValue("Repo.getRecord"))
    .then(() => search.press("Escape"))
    .then(() => expect(search).toHaveValue(""))
    .then(() => search.fill("XrpcClient.query"))
    .then(() =>
      expect(page.locator("article li a").first()).toHaveAttribute(
        "href",
        "/docs/reference/xrpcclient#query",
      ),
    )
    .then(() =>
      page
        .locator('article li a[href="/docs/reference/xrpcclient#query"]')
        .click(),
    )
    .then(() =>
      expect(page).toHaveURL(/\/docs\/reference\/xrpcclient\/?#query$/u),
    )
    .then(() => expect(page.locator("#query")).toBeInViewport())
    .then(() =>
      expect(page.locator("article")).toContainText("declare const query:"),
    );
});

test("Tab continues at the chosen API symbol after a keyboard search", ({
  page,
}) => {
  const result = page.getByRole("article").getByRole("link", {
    name: "endpoints",
    exact: true,
  });

  return page
    .setViewportSize({ width: 1440, height: 810 })
    .then(() => page.goto("/docs/reference"))
    .then(() => page.getByRole("searchbox").fill("Repo.endpoints"))
    .then(() => result.press("Enter"))
    .then(() => expect(page.locator("#endpoints")).toBeFocused())
    .then(() => expect(page.locator("#endpoints")).toBeInViewport())
    .then(() => page.keyboard.press("Tab"))
    .then(() =>
      expect(
        page.getByRole("link", { name: "Link to endpoints", exact: true }),
      ).toBeFocused(),
    );
});

test("Back and reload restore the API search without a history entry per keystroke", ({
  page,
}) => {
  const search = page.getByRole("searchbox");
  const results = page.getByRole("article").locator(".api-module");

  return page
    .goto("/")
    .then(() =>
      page.getByRole("link", { name: "API reference" }).first().click(),
    )
    .then(() => search.pressSequentially("Repo.getRecord"))
    .then(() =>
      results.getByRole("link", { name: "getRecord", exact: true }).click(),
    )
    .then(() => expect(page.locator("#getrecord")).toBeInViewport())
    .then(() => page.goBack())
    .then(() => expect(search).toHaveValue("Repo.getRecord"))
    .then(() =>
      expect(page).toHaveURL(/\/docs\/reference\/?\?q=Repo\.getRecord$/u),
    )
    .then(() => page.reload())
    .then(() => expect(search).toHaveValue("Repo.getRecord"))
    .then(() => expect(results).toHaveCount(1))
    .then(() => search.press("Escape"))
    .then(() => expect(page).toHaveURL(/\/docs\/reference\/?$/u))
    .then(() => page.goBack())
    .then(() => expect(page).toHaveURL("/"));
});

test("reference search ranks packages first and finds categories, descriptions and operations", ({
  page,
}) => {
  const search = page.getByRole("searchbox");
  const article = page.getByRole("article");
  const modules = article.locator(".api-module h2 a");

  return page
    .goto("/docs/reference")
    .then(() => search.fill("effect-atproto/bs"))
    .then(() => expect(modules).toHaveText(["Post", "Profile"]))
    .then(() => search.fill("bs"))
    .then(() =>
      expect(
        article.getByRole("link", { name: "subscribeRepos" }),
      ).toBeVisible(),
    )
    .then(() => expect(modules.first()).toHaveText("Post"))
    .then(() => expect(modules.nth(1)).toHaveText("Profile"))
    .then(() => search.fill("write records"))
    .then(() =>
      expect(
        article.getByRole("heading", { name: "Write records" }),
      ).toBeVisible(),
    )
    .then(() =>
      expect(article.getByRole("link", { name: "putRecord" })).toBeVisible(),
    )
    .then(() =>
      expect(article.getByRole("link", { name: "listRecords" })).toHaveCount(0),
    )
    .then(() => search.fill("block hashes and declared roots"))
    .then(() =>
      expect(
        article.getByRole("link", { name: "Car", exact: true }),
      ).toBeVisible(),
    )
    .then(() => search.fill("  REPOSITORY HEADS  "))
    .then(() =>
      expect(
        article
          .getByRole("listitem")
          .filter({ hasText: "listRepos" })
          .locator("mark"),
      ).toHaveText("repository heads"),
    )
    .then(() =>
      article.getByRole("link", { name: "listRepos", exact: true }).click(),
    )
    .then(() =>
      expect(page).toHaveURL(/\/docs\/reference\/sync\/?#listrepos$/u),
    )
    .then(() => expect(page.locator("#listrepos")).toBeInViewport());
});

test("long signatures expand by keyboard and copy without their labels", ({
  page,
  context,
}) => {
  const signature = page
    .locator("details.code-block")
    .filter({ hasText: "declare const subscribeRepos:" });

  const summary = signature.locator("summary");
  const code = signature.locator("pre");

  return context
    .grantPermissions(["clipboard-read", "clipboard-write"])
    .then(() => page.setViewportSize({ width: 375, height: 760 }))
    .then(() => page.goto("/docs/reference/sync#subscriberepos"))
    .then(() => expect(page.locator("#subscriberepos")).toBeInViewport())
    .then(() => expect(summary).toHaveText(/Signature \(\d+ lines\)/u))
    .then(() => expect(code).toBeHidden())
    .then(() => summary.press("Enter"))
    .then(() => expect(code).toBeVisible())
    .then(() => signature.getByRole("button", { name: "Copy" }).click())
    .then(() =>
      expect(signature.getByRole("button", { name: "Copied" })).toBeVisible(),
    )
    .then(() =>
      code.evaluate((element) =>
        element.ownerDocument.defaultView?.navigator.clipboard.readText(),
      ),
    )
    .then((text) => expect(text).toMatch(/^declare const subscribeRepos:/u))
    .then(() => summary.press("Space"))
    .then(() => expect(code).toBeHidden());
});

test("reference callouts retain links and examples stay open alongside short signatures", ({
  page,
}) => {
  const warning = page
    .getByRole("note", { name: "Gotchas" })
    .filter({ hasText: "ResponseError" });

  return page
    .goto("/docs/reference/xrpcclient#query-1")
    .then(() =>
      expect(
        page.getByText(
          "Example (Count downloaded bytes without buffering the blob)",
        ),
      ).toBeVisible(),
    )
    .then(() =>
      expect(
        page.locator("pre").filter({ hasText: /^readonly query: Query;/u }),
      ).toBeVisible(),
    )
    .then(() => warning.getByRole("link", { name: "ResponseError" }).click())
    .then(() => expect(page.locator("#responseerror-class")).toBeInViewport());
});

test("the mobile menu reaches the diagram and the theme persists", ({
  page,
}) => {
  return page
    .setViewportSize({ width: 375, height: 760 })
    .then(() =>
      page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" }),
    )
    .then(() => page.goto("/"))
    .then(() => page.getByRole("button", { name: "Dark mode" }).click())
    .then(() =>
      page.getByRole("link", { name: /Read public Bluesky data/u }).click(),
    )
    .then(() =>
      page.getByRole("button", { name: "Browse documentation" }).click(),
    )
    .then(() =>
      page
        .getByRole("link", {
          name: "Get started",
        })
        .click(),
    )
    .then(() => page.locator(".diagram").scrollIntoViewIfNeeded())
    .then(() =>
      expect(
        page.getByRole("img", { name: "How posts reach a feed" }),
      ).toBeVisible(),
    )
    .then(() => expect(page.locator(".diagram")).toContainText("AppView"))
    .then(() =>
      expect(
        page.getByRole("navigation", { name: "Documentation" }),
      ).not.toBeVisible(),
    )
    .then(() => page.reload())
    .then(() =>
      expect(page.getByRole("button", { name: "Dark mode" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    )
    .then(() =>
      page
        .locator("html")
        .evaluate((root) => root.scrollWidth)
        .then((width) => expect(width).toBeLessThanOrEqual(375)),
    );
});

test("the runnable feed source is highlighted and fits without nested scrolling", ({
  page,
}) => {
  const example = page
    .locator(".code-block")
    .filter({ has: page.getByText("feed.ts", { exact: true }) });

  const source = example.locator("pre");

  return page
    .setViewportSize({ width: 375, height: 680 })
    .then(() =>
      page.route(appView, (route) => route.fulfill({ json: { feed: [] } })),
    )
    .then(() => page.goto(feedUrl))
    .then(() => expect(source).toContainText("export const readFeed"))
    .then(() =>
      expect(
        source.locator("span[style*='--shiki-light']").first(),
      ).toBeVisible(),
    )
    .then(() =>
      source.evaluate(
        (el) =>
          el.scrollHeight <= el.clientHeight &&
          el.scrollWidth <= el.clientWidth,
      ),
    )
    .then((fits) => expect(fits).toBe(true));
});

test("the feed uses the SDK request, retains records on error and retries", ({
  page,
}) => {
  const request = page.waitForRequest(appView);
  const panel = page.getByRole("region", { name: "Bluesky feed" });

  return page
    .route(appView, (route) => route.fulfill({ json: { feed: [] } }))
    .then(() =>
      page.route(
        appView,
        (route) => route.fulfill({ json: { feed: "invalid" } }),
        { times: 1 },
      ),
    )
    .then(() =>
      page.route(
        appView,
        (route) => route.fulfill({ json: { feed: [{ post }] } }),
        { times: 1 },
      ),
    )
    .then(() => page.goto(feedUrl))
    .then(() =>
      request.then((result) => {
        const url = new URL(result.url());
        expect(url.pathname).toBe("/xrpc/app.bsky.feed.getAuthorFeed");
        expect(url.searchParams.get("actor")).toBe("bsky.app");
        expect(url.searchParams.get("limit")).toBe("5");
      }),
    )
    .then(() =>
      expect(panel.getByRole("status")).toContainText(
        "1 post returned (up to 5 requested)",
      ),
    )
    .then(() => expect(panel).toContainText(post.record.text))
    .then(() => panel.getByText("Inspect request").press("Enter"))
    .then(() => expect(panel.getByText("posts_and_replies_only")).toBeVisible())
    .then(() => panel.getByLabel("Record details for post 1").press("Space"))
    .then(() => expect(panel.getByText(post.cid)).toBeVisible())
    .then(() => panel.getByRole("button", { name: "Refresh" }).press("Enter"))
    .then(() =>
      expect(panel.getByRole("status")).toContainText(
        "Refresh failed. Showing posts fetched at",
      ),
    )
    .then(() => expect(panel).toContainText(post.record.text))
    .then(() =>
      expect(panel.getByRole("button", { name: "Retry" })).toBeFocused(),
    )
    .then(() => page.keyboard.press("Enter"))
    .then(() =>
      expect(panel.getByRole("status")).toContainText(
        "This request returned no posts.",
      ),
    )
    .then(() =>
      expect(panel.getByRole("button", { name: "Refresh" })).toBeFocused(),
    )
    .then(() => expect(panel).not.toContainText(post.record.text));
});

test.describe("recent posts without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("readers can inspect fictional records without waiting for a live feed", ({
    page,
  }) => {
    const panel = page.getByRole("region", { name: "Bluesky feed" });

    return page
      .goto(feedUrl)
      .then(() =>
        expect(page.getByRole("button", { name: "Copy" })).toHaveCount(0),
      )
      .then(() =>
        expect(panel.getByText("Sample posts", { exact: true })).toBeVisible(),
      )
      .then(() =>
        expect(panel.getByRole("status")).toContainText("fictional posts"),
      )
      .then(() =>
        expect(
          panel.getByRole("button", { name: /Refresh|Retry/u }),
        ).toHaveCount(0),
      )
      .then(() => expect(panel.getByRole("article")).toHaveCount(2))
      .then(() => panel.getByLabel("Record details for post 1").press("Enter"))
      .then(() =>
        expect(
          panel.getByText(/^at:\/\/did:web:birds\.example\//u).first(),
        ).toBeVisible(),
      )
      .then(() => expect(panel.getByText(/^bafyre/u).first()).toBeVisible());
  });
});

test("a reader inspecting a sample keeps focus while live posts load", ({
  page,
}) => {
  const panel = page.getByRole("region", { name: "Bluesky feed" });
  const sample = panel.getByLabel("Record details for post 1");

  return page
    .route("**/*.js", (route) =>
      panel
        .locator("article details[open]")
        .waitFor()
        .then(() => route.continue()),
    )
    .then(() =>
      page.route(appView, (route) =>
        expect(panel.getByRole("status"))
          .toContainText("Loading posts")
          .then(() => expect(sample).toBeFocused())
          .then(() =>
            expect(panel.locator("article details[open]")).toBeVisible(),
          )
          .then(() => route.fulfill({ json: { feed: [{ post }] } })),
      ),
    )
    .then(() => page.goto(feedUrl, { waitUntil: "commit" }))
    .then(() => sample.press("Enter"))
    .then(() => expect(panel.getByText(post.record.text)).toBeVisible())
    .then(() => expect(panel.getByText("Inspect request")).toBeFocused());
});

test("the first failed read shows samples until the next successful fetch", ({
  page,
}) => {
  const panel = page.getByRole("region", { name: "Bluesky feed" });
  const samples = panel.getByText("Sample posts", { exact: true });

  return page
    .route(appView, (route) => route.fulfill({ json: { feed: [{ post }] } }))
    .then(() => page.route(appView, (route) => route.abort(), { times: 1 }))
    .then(() => page.goto(feedUrl))
    .then(() => expect(samples).toBeVisible())
    .then(() =>
      expect(panel.getByRole("status")).toContainText(
        "Showing fictional posts",
      ),
    )
    .then(() => expect(panel.getByText("Last request")).toBeVisible())
    .then(() => panel.getByRole("button", { name: "Retry" }).click())
    .then(() => expect(panel.getByText(post.record.text)).toBeVisible())
    .then(() => expect(samples).not.toBeVisible());
});

test("a stalled AppView request times out", ({ page }) => {
  return page
    .route(appView, () => undefined)
    .then(() => page.goto(feedUrl))
    .then(() =>
      expect(page.getByRole("status")).toContainText(
        "did not respond in time",
        { timeout: 14000 },
      ),
    )
    .then(() =>
      expect(page.getByRole("button", { name: "Retry" })).toBeEnabled(),
    );
});

test("a direct tutorial URL marks the active page and copies the shell command", ({
  page,
  context,
}) => {
  const active = page.locator('[data-slot="sidebar"] [aria-current="page"]');
  const block = page.locator(".code-block").first();

  return context
    .grantPermissions(["clipboard-read", "clipboard-write"])
    .then(() => page.goto("/docs/tutorials/profile/"))
    .then(() => expect(active).toHaveText("Read a public Bluesky profile"))
    .then(() => block.getByRole("button", { name: "Copy" }).click())
    .then(() =>
      expect(block.getByRole("button", { name: "Copied" })).toBeVisible(),
    )
    .then(() =>
      block.evaluate((element) =>
        element.ownerDocument.defaultView?.navigator.clipboard.readText(),
      ),
    )
    .then((contents) =>
      expect(contents).toContain(
        "mkdir bluesky-profile\ncd bluesky-profile\nnpm init -y",
      ),
    );
});

test("the docs and API share one sidebar across articles and direct links", ({
  page,
}) => {
  const menu = page.getByRole("navigation", {
    name: "Documentation",
    exact: true,
  });

  const toggle = page.getByRole("button", { name: "Toggle sidebar" });

  const reference = page
    .getByRole("banner")
    .getByRole("link", { name: "API reference" });

  const moduleLink = menu.getByRole("link", {
    name: "XrpcClient",
    exact: true,
  });

  const guide = menu.getByRole("link", { name: "Resolve a handle" });

  return page
    .goto("/docs")
    .then(() =>
      expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Get started with effect-atproto",
      ),
    )
    .then(() =>
      expect(menu.getByRole("link", { name: "Get started" })).toHaveAttribute(
        "aria-current",
        "page",
      ),
    )
    .then(() =>
      menu.locator("summary", { hasText: /^effect-atproto$/u }).press("Enter"),
    )
    .then(() => moduleLink.click())
    .then(() => expect(page.locator("article h1")).toContainText("XrpcClient"))
    .then(() => page.reload())
    .then(() => expect(moduleLink).toHaveAttribute("aria-current", "page"))
    .then(() => expect(moduleLink).toBeInViewport())
    .then(() => toggle.click())
    .then(() => expect(menu).not.toBeVisible())
    .then(() => toggle.click())
    .then(() => menu.locator("summary", { hasText: "How-to guides" }).click())
    .then(() => guide.click())
    .then(() => expect(guide).toHaveAttribute("aria-current", "page"))
    .then(() => reference.click())
    .then(() => expect(reference).toHaveAttribute("aria-current", "page"))
    .then(() => expect(menu.locator('[aria-current="page"]')).toHaveCount(0))
    .then(() => expect(page.getByRole("searchbox")).toBeVisible());
});

test("opening the last package reveals its links without moving keyboard focus", ({
  page,
}) => {
  const menu = page.getByRole("navigation", {
    name: "Documentation",
    exact: true,
  });

  const group = menu.locator("summary", { hasText: "effect-atproto/bsky" });
  const profile = menu.getByRole("link", { name: "Profile", exact: true });

  return page
    .setViewportSize({ width: 1280, height: 460 })
    .then(() => page.goto("/docs"))
    .then(() =>
      expect(
        page.getByRole("button", { name: "Toggle sidebar" }),
      ).toBeVisible(),
    )
    .then(() => group.press("Enter"))
    .then(() => expect(group).toBeFocused())
    .then(() => expect(group).toBeInViewport({ ratio: 1 }))
    .then(() => expect(profile).toBeInViewport({ ratio: 1 }));
});

test("the current module stays visible when the window gets shorter", ({
  page,
}) => {
  const menu = page.getByRole("navigation", {
    name: "Documentation",
    exact: true,
  });

  const current = menu.getByRole("link", { name: "XrpcClient", exact: true });

  return page
    .setViewportSize({ width: 1280, height: 980 })
    .then(() => page.goto("/docs/reference/xrpcclient"))
    .then(() =>
      expect(
        page.getByRole("button", { name: "Toggle sidebar" }),
      ).toBeVisible(),
    )
    .then(() => expect(current).toBeInViewport({ ratio: 1 }))
    .then(() => page.setViewportSize({ width: 1280, height: 450 }))
    .then(() => expect(current).toBeInViewport({ ratio: 1 }));
});

for (const [path, scenario] of [
  ["/docs/reference", "on the API index"],
  ["/docs/reference/aturi", "after collapsing the current package"],
] as const) {
  test(`resizing keeps the focused package visible ${scenario}`, ({ page }) => {
    const menu = page.getByRole("navigation", {
      name: "Documentation",
      exact: true,
    });

    const core = menu.locator("summary", { hasText: /^effect-atproto$/u });

    const generator = menu.locator("summary", {
      hasText: "effect-atproto/lexicon-generator",
    });

    const oauth = menu.locator("summary", {
      hasText: /^effect-atproto\/oauth$/u,
    });

    const browser = menu.locator("summary", {
      hasText: "effect-atproto/oauth/browser",
    });

    const node = menu.locator("summary", {
      hasText: "effect-atproto/oauth/node",
    });

    const bsky = menu.locator("summary", { hasText: "effect-atproto/bsky" });

    return page
      .setViewportSize({ width: 1280, height: 800 })
      .then(() => page.goto(path))
      .then(() =>
        expect(
          page.getByRole("button", { name: "Toggle sidebar" }),
        ).toBeVisible(),
      )
      .then(() =>
        path === "/docs/reference" ? undefined : core.press("Enter"),
      )
      .then(() => core.press("Tab"))
      .then(() => expect(generator).toBeFocused())
      .then(() => generator.press("Tab"))
      .then(() => expect(oauth).toBeFocused())
      .then(() => oauth.press("Tab"))
      .then(() => expect(browser).toBeFocused())
      .then(() => browser.press("Tab"))
      .then(() => expect(node).toBeFocused())
      .then(() => node.press("Tab"))
      .then(() => expect(bsky).toBeFocused())
      .then(() => page.setViewportSize({ width: 1280, height: 450 }))
      .then(() => expect(bsky).toBeInViewport({ ratio: 1 }))
      .then(() => expect(bsky).toBeFocused());
  });
}

test.describe("prerendered documentation navigation", () => {
  test.use({ javaScriptEnabled: false });

  test("readers can browse the static API index without inactive controls", ({
    page,
  }) => {
    return page
      .goto("/")
      .then(() =>
        expect(page.getByRole("button", { name: "Dark mode" })).toHaveCount(0),
      )
      .then(() => page.goto("/docs/reference"))
      .then(() => expect(page.getByRole("searchbox")).toHaveCount(0))
      .then(() => expect(page.locator("article noscript p")).toBeVisible())
      .then(() =>
        expect(
          page
            .locator("article")
            .getByRole("link", { name: "getRecord", exact: true })
            .first(),
        ).toBeVisible(),
      );
  });

  test("the native menu links to guides and API modules without scripts", ({
    page,
  }) => {
    const trigger = page.getByRole("button", { name: "Browse documentation" });

    const nav = page.getByRole("navigation", {
      name: "Documentation",
      exact: true,
    });

    return page
      .setViewportSize({ width: 375, height: 760 })
      .then(() => page.goto("/docs"))
      .then(() => expect(nav).toBeHidden())
      .then(() => trigger.press("Enter"))
      .then(() => trigger.click({ trial: true }))
      .then(() => page.keyboard.press("Tab"))
      .then(() => page.keyboard.press("Shift+Tab"))
      .then(() => expect(trigger).toBeFocused())
      .then(() => trigger.click({ trial: true }))
      .then(() => expect(page.getByRole("main")).toBeHidden())
      .then(() =>
        expect(nav.getByRole("link", { name: "Get started" })).toHaveAttribute(
          "aria-current",
          "page",
        ),
      )
      .then(() => page.keyboard.press("Escape"))
      .then(() => expect(nav).toBeHidden())
      .then(() => expect(page.getByRole("main")).toBeVisible())
      .then(() => trigger.click())
      .then(() =>
        page.getByRole("button", { name: "Close documentation" }).click(),
      )
      .then(() => expect(nav).toBeHidden())
      .then(() => trigger.click())
      .then(() =>
        nav.locator("summary", { hasText: "effect-atproto/bsky" }).click(),
      )
      .then(() =>
        nav.getByRole("link", { name: "Profile", exact: true }).click(),
      )
      .then(() => expect(page).toHaveURL(/\/docs\/reference\/profile\/?$/u))
      .then(() => page.setViewportSize({ width: 1280, height: 720 }))
      .then(() => expect(trigger).toBeHidden())
      .then(() => expect(nav.locator('[aria-current="page"]')).toBeVisible())
      .then(() => nav.locator("summary", { hasText: "How-to guides" }).click())
      .then(() => nav.getByRole("link", { name: "Resolve a handle" }).click())
      .then(() =>
        expect(page).toHaveURL(/\/docs\/how-to\/resolve-handle\/?$/u),
      );
  });
});

test("the menu stays open during startup and Escape returns focus to its trigger", ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "Browse documentation" });

  const menu = page.getByRole("navigation", {
    name: "Documentation",
    exact: true,
  });

  return (
    page
      .setViewportSize({ width: 375, height: 760 })
      .then(() =>
        page.route("**/*.js", (route) =>
          menu.waitFor().then(() => route.continue()),
        ),
      )
      .then(() => page.goto("/docs/reference", { waitUntil: "commit" }))
      .then(() => trigger.press("Enter"))
      // The search input becomes enabled on hydration, behind the open menu.
      .then(() =>
        expect(
          page.getByRole("searchbox", { includeHidden: true }),
        ).toBeEnabled(),
      )
      .then(() => expect(menu).toBeVisible())
      .then(() => page.keyboard.press("Escape"))
      .then(() => expect(trigger).toHaveAttribute("aria-haspopup", "dialog"))
      .then(() => expect(trigger).toBeFocused())
      .then(() => page.keyboard.press("Enter"))
      .then(() => expect(page.getByRole("dialog")).toBeVisible())
  );
});

test.describe("touch controls", () => {
  test.use({ hasTouch: true });

  test("a failed copy gives touch readers visible feedback", ({ page }) => {
    const copy = page.getByRole("button", { name: "Copy" }).first();

    return page
      .goto("/docs/tutorials/profile")
      .then(() =>
        copy.evaluate((button) => {
          const host = button.ownerDocument.defaultView;

          if (host)
            Object.defineProperty(host.navigator, "clipboard", {
              value: undefined,
            });
        }),
      )
      .then(() => copy.tap())
      .then(() =>
        expect(page.locator(".code-copy-failure")).toHaveText("Copy failed"),
      )
      .then(() =>
        expect(page.locator(".code-copy-failure")).toBeInViewport({
          ratio: 0.99,
        }),
      );
  });

  test("permalinks are visible and tappable without hover", ({ page }) => {
    const link = page.getByRole("link", {
      name: "Link to API reference",
      exact: true,
    });

    return page
      .setViewportSize({ width: 390, height: 844 })
      .then(() => page.goto("/docs/reference"))
      .then(() => expect(link).toHaveCSS("opacity", "1"))
      .then(() => link.boundingBox())
      .then((box) => {
        expect(box?.width).toBeGreaterThanOrEqual(44);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      })
      .then(() => link.tap())
      .then(() => expect(page).toHaveURL(/#api-reference$/u))
      .then(() => page.setViewportSize({ width: 320, height: 720 }))
      .then(() => page.goto("/docs/reference/repo"))
      .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
      .then(() =>
        page.locator(".heading-anchor").evaluateAll((links) => {
          for (const entry of links) {
            if (entry.getBoundingClientRect().right > 320) return false;
          }

          return links.length > 0;
        }),
      )
      .then((fits) => expect(fits).toBe(true));
  });
});

test("the mobile drawer restores focus on Escape and closes on navigation", ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "Browse documentation" });
  const dialog = page.getByRole("dialog");

  return page
    .setViewportSize({ width: 360, height: 680 })
    .then(() => page.goto("/docs/reference/xrpcclient#query-1"))
    .then(() => expect(trigger).toHaveAttribute("aria-haspopup", "dialog"))
    .then(() => trigger.click())
    .then(() =>
      expect(dialog.locator('[aria-current="page"]')).toBeInViewport(),
    )
    .then(() => page.keyboard.press("Escape"))
    .then(() => expect(trigger).toBeFocused())
    .then(() => trigger.click())
    .then(() => dialog.getByRole("link", { name: "Get started" }).click())
    .then(() => expect(dialog).not.toBeVisible())
    .then(() => expect(page).toHaveURL(/\/docs\/?$/u));
});

test("the short landscape menu scrolls past its header to the guide links", ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "Browse documentation" });
  const menu = page.getByRole("dialog");
  const current = menu.getByRole("link", { name: "Repo", exact: true });

  return page
    .setViewportSize({ width: 667, height: 240 })
    .then(() => page.goto("/docs/reference/repo"))
    .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
    .then(() => expect(trigger).toHaveAttribute("aria-haspopup", "dialog"))
    .then(() => trigger.click())
    .then(() => expect(current).toBeInViewport())
    .then(() => page.keyboard.press("Escape"))
    .then(() => expect(trigger).toBeFocused())
    .then(() => trigger.click())
    .then(() => menu.getByRole("link", { name: "Get started" }).click())
    .then(() => expect(page).toHaveURL(/\/docs\/?$/u));
});

test("mobile controls have room to tap and clear returns focus to search", ({
  page,
}) => {
  const search = page.getByRole("searchbox");
  const clear = page.getByRole("button", { name: "Clear search" });
  const theme = page.getByRole("button", { name: "Dark mode" });

  return page
    .setViewportSize({ width: 320, height: 720 })
    .then(() => page.goto("/docs/reference"))
    .then(() => expect(theme).toHaveCSS("width", "44px"))
    .then(() => search.fill("XrpcClient.query"))
    .then(() => expect(clear).toHaveCSS("height", "44px"))
    .then(() => clear.click())
    .then(() => expect(search).toBeFocused())
    .then(() => expect(search).toHaveValue(""))
    .then(() => expect(clear).toBeHidden())
    .then(() => page.goto("/docs/tutorials/profile"))
    .then(() =>
      expect(page.getByRole("button", { name: "Copy" }).first()).toHaveCSS(
        "width",
        "44px",
      ),
    )
    .then(() => page.goto("/"))
    .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
    .then(() => page.locator("html").evaluate((root) => root.scrollWidth))
    .then((width) => expect(width).toBeLessThanOrEqual(320));
});

test("the navigation sheet closes when switching to the desktop sidebar", ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "Browse documentation" });
  const sheet = page.getByRole("dialog");

  return page
    .setViewportSize({ width: 375, height: 680 })
    .then(() => page.goto("/docs"))
    .then(() => expect(trigger).toHaveAttribute("aria-haspopup", "dialog"))
    .then(() => trigger.click())
    .then(() =>
      sheet.getByRole("button", { name: "Close documentation" }).click(),
    )
    .then(() => expect(trigger).toBeFocused())
    .then(() => trigger.click())
    .then(() => expect(sheet).toBeVisible())
    .then(() => page.setViewportSize({ width: 1080, height: 680 }))
    .then(() => expect(sheet).toBeHidden())
    .then(() =>
      expect(
        page.getByRole("navigation", { name: "Documentation", exact: true }),
      ).toBeVisible(),
    )
    .then(() => page.setViewportSize({ width: 375, height: 680 }))
    .then(() => expect(trigger).toBeVisible())
    .then(() => expect(sheet).toBeHidden());
});

test("the article keeps room to read when text grows at desktop width", ({
  page,
}) => {
  const outline = page.getByRole("navigation", { name: "On this page" });
  const disclosure = page.locator("summary", { hasText: "On this page" });
  const article = page.getByRole("article");
  const menu = page.getByRole("button", { name: "Browse documentation" });

  return page
    .setViewportSize({ width: 1280, height: 800 })
    .then(() => page.goto("/docs/reference/repo"))
    .then(() => expect(outline).toBeVisible())
    .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
    .then(() => expect(menu).toBeVisible())
    .then(() => expect(outline).toBeHidden())
    .then(() => expect(disclosure).toBeVisible())
    .then(() => article.evaluate((el) => el.clientWidth))
    .then((width) => expect(width).toBeGreaterThan(1000))
    .then(() => disclosure.click())
    .then(() => expect(outline).toBeVisible())
    .then(() =>
      outline.getByRole("link", { name: "endpoints", exact: true }).click(),
    )
    .then(() => expect(page.locator("#endpoints")).toBeInViewport());
});

test("guide diagrams align with prose and API signatures have extra room", ({
  page,
}) => {
  const paragraph = page.locator(".docs-prose > p").first();
  const diagram = page.getByRole("region", { name: "Flowchart" });

  return page
    .setViewportSize({ width: 1440, height: 900 })
    .then(() => page.goto("/docs"))
    .then(() =>
      paragraph.evaluate((element) => {
        const { x, width } = element.getBoundingClientRect();

        return { x, width };
      }),
    )
    .then((prose) =>
      diagram
        .boundingBox()
        .then((box) => expect(box).toMatchObject(prose))
        .then(() => page.goto("/docs/reference/xrpcclient"))
        .then(() => page.locator(".code-block").first().boundingBox())
        .then((code) => expect(code?.width).toBeGreaterThan(prose.width)),
    );
});

test.describe("prerendered diagrams", () => {
  test.use({ javaScriptEnabled: false });

  for (const [path, title] of [
    ["/docs", "How posts reach a feed"],
    ["/docs/explanation/xrpc", "When getProfile runs"],
    ["/docs/how-to/resolve-handle", "Verifying bsky.app"],
    ["/docs/how-to/read-record", "AT URI to getRecord"],
    ["/docs/tutorials/verify-update", "Verify an update"],
  ] as const) {
    test(`${path} has a named diagram and text without JavaScript`, ({
      page,
    }) => {
      const diagram = page.getByRole("region", {
        name: /Flowchart|Sequence diagram/u,
      });

      const svg = diagram.getByRole("img");

      return page
        .setViewportSize({ width: 320, height: 720 })
        .then(() => page.goto(path))
        .then(() => expect(svg).toHaveAccessibleName(title))
        .then(() => expect(diagram).toHaveAttribute("tabindex", "0"))
        .then(() => expect(diagram).toHaveCSS("background-image", "none"))
        .then(() => expect(diagram.locator("p")).toBeVisible())
        .then(() => diagram.locator("p").innerText())
        .then((description) => {
          expect(description).not.toBe("");

          return expect(svg).toHaveAccessibleDescription(description);
        })
        .then(() =>
          expect(
            page.getByRole("button", { name: "Read as text" }),
          ).toBeHidden(),
        )
        .then(() =>
          expect(svg.locator("text > tspan.row ~ tspan.row")).toHaveCount(0),
        )
        .then(() =>
          diagram.evaluate(
            (element) => element.scrollWidth <= element.clientWidth,
          ),
        )
        .then((fits) => expect(fits).toBe(true))
        .then(() => page.setViewportSize({ width: 1440, height: 900 }))
        .then(() => expect(svg).toHaveAccessibleName(title));
    });
  }
});

test("the flowchart fits a phone and follows the theme", ({ page }) => {
  const diagram = page.getByRole("region", { name: "Flowchart" });
  const svg = diagram.getByRole("img");
  const signal = svg.locator(".flowchart-link").first();

  return page
    .setViewportSize({ width: 320, height: 600 })
    .then(() => page.emulateMedia({ colorScheme: "light" }))
    .then(() => page.goto("/docs"))
    .then(() => expect(diagram.locator("p")).toContainText("Two authors"))
    .then(() => expect(svg).toBeVisible())
    .then(() => diagram.scrollIntoViewIfNeeded())
    .then(() => expect(signal).toHaveCSS("stroke", "rgb(69, 40, 170)"))
    .then(() => expect(diagram.locator("p")).toBeHidden())
    .then(() =>
      expect(svg.locator("title")).toHaveText("How posts reach a feed"),
    )
    .then(() =>
      expect(svg.locator(".node.service")).toHaveText([
        "Alice's PDS",
        "Bob's PDS",
        "Relay",
        "AppView",
      ]),
    )
    .then(() =>
      expect(svg.locator(".node.consumer")).toHaveText("Book club app"),
    )
    .then(() =>
      diagram.evaluate((element) => element.scrollWidth <= element.clientWidth),
    )
    .then((fits) => expect(fits).toBe(true))
    .then(() => page.getByRole("button", { name: "Dark mode" }).click())
    .then(() =>
      expect(diagram).toHaveCSS("background-color", "rgb(44, 41, 59)"),
    )
    .then(() => expect(signal).toHaveCSS("stroke", "rgb(200, 179, 255)"))
    .then(() =>
      expect(svg.locator(".node.default tspan").first()).toHaveCSS(
        "fill",
        "rgb(249, 247, 238)",
      ),
    );
});

test("the diagram toggle keeps an ink focus outline on mint in both themes", ({
  page,
}) => {
  const diagram = page.getByRole("region", { name: "Sequence diagram" });
  const read = page.getByRole("button", { name: "Read as text" });

  const checkRing = () =>
    read
      .hover()
      .then(() => expect(read).toBeFocused())
      .then(() =>
        expect(read).toHaveCSS("background-color", "rgb(101, 237, 196)"),
      )
      .then(() => expect(read).toHaveCSS("outline-style", "solid"))
      .then(() => expect(read).toHaveCSS("outline-color", "rgb(22, 20, 28)"));

  return page
    .emulateMedia({ colorScheme: "light" })
    .then(() => page.goto("/docs/explanation/xrpc"))
    .then(() => diagram.scrollIntoViewIfNeeded())
    .then(() => expect(read).toBeVisible())
    .then(() => diagram.press("Shift+Tab"))
    .then(checkRing)
    .then(() => page.emulateMedia({ colorScheme: "dark" }))
    .then(checkRing);
});

test("readers can switch to text, resize and return to a legible diagram", ({
  page,
}) => {
  const diagram = page.getByRole("region", { name: "Sequence diagram" });
  const svg = diagram.getByRole("img");
  const read = page.getByRole("button", { name: "Read as text" });
  const show = page.getByRole("button", { name: "Show diagram" });
  const note = svg.locator("rect.note");

  return page
    .setViewportSize({ width: 1440, height: 900 })
    .then(() => page.goto("/docs/explanation/xrpc"))
    .then(() => diagram.scrollIntoViewIfNeeded())
    .then(() => expect(read).toBeVisible())
    .then(() =>
      expect(svg.locator("rect.actor").first()).toHaveAttribute("width", "128"),
    )
    .then(() => read.press("Enter"))
    .then(() => expect(diagram.locator("p")).toBeVisible())
    .then(() => expect(svg).toHaveCount(0))
    .then(() => expect(diagram).not.toHaveAttribute("tabindex"))
    .then(() => page.setViewportSize({ width: 320, height: 720 }))
    .then(() => show.press("Space"))
    .then(() =>
      expect(svg.locator("rect.actor").first()).toHaveAttribute("width", "92"),
    )
    .then(() => expect(read).toBeFocused())
    .then(() => expect(note).toBeVisible())
    .then(() =>
      note.evaluate((rect) => {
        const label = rect.nextElementSibling?.getBoundingClientRect();
        const box = rect.getBoundingClientRect();

        return label && label.top >= box.top && label.bottom <= box.bottom;
      }),
    )
    .then((fits) => expect(fits).toBe(true));
});

test("the sequence keeps the caller and service distinct across themes", ({
  page,
}) => {
  const diagram = page.getByRole("region", { name: "Sequence diagram" });
  const svg = diagram.getByRole("img");
  const caller = svg.locator('rect.actor[name="App"]');
  const service = svg.locator('rect.actor[name="Service"]');
  const reply = svg.locator(".messageLine1").first();

  return page
    .emulateMedia({ colorScheme: "light" })
    .then(() => page.goto("/docs/explanation/xrpc"))
    .then(() => diagram.scrollIntoViewIfNeeded())
    .then(() => expect(caller).toHaveCSS("fill", "rgb(225, 252, 87)"))
    .then(() => expect(service).toHaveCSS("fill", "rgb(101, 237, 196)"))
    .then(() => expect(reply).toHaveCSS("stroke", "rgb(69, 40, 170)"))
    .then(() => page.getByRole("button", { name: "Dark mode" }).click())
    .then(() => expect(reply).toHaveCSS("stroke", "rgb(200, 179, 255)"))
    .then(() => expect(caller).toHaveCSS("fill", "rgb(225, 252, 87)"))
    .then(() =>
      expect(
        svg.locator("text.actor").filter({ hasText: "AppView" }),
      ).toHaveCSS("fill", "rgb(22, 20, 28)"),
    );
});

test("keyboard users can skip the sidebar without moving the toolbar", ({
  page,
}) => {
  const skip = page.getByRole("link", { name: "Skip to content" });
  const toolbar = page.locator(".docs-toolbar");

  return page
    .goto("/docs/reference")
    .then(() => page.keyboard.press("Tab"))
    .then(() => expect(skip).toBeFocused())
    .then(() => expect(skip).toBeInViewport())
    .then(() => toolbar.boundingBox())
    .then((box) => expect(box?.y).toBe(0))
    .then(() => page.keyboard.press("Enter"))
    .then(() => expect(page.getByRole("main")).toBeFocused())
    .then(() => page.keyboard.press("Tab"))
    .then(() =>
      expect(
        page.getByRole("link", { name: "Link to API reference" }),
      ).toBeFocused(),
    );
});

test("the mobile outline reaches a grouped service operation and its related guide", ({
  page,
}) => {
  const outline = page.getByRole("navigation", { name: "On this page" });
  const article = page.getByRole("article");

  return page
    .setViewportSize({ width: 375, height: 720 })
    .then(() => page.goto("/docs/reference/xrpcclient"))
    .then(() => page.getByText("On this page", { exact: true }).first().click())
    .then(() => outline.locator('a[href="#procedure-1"]').click())
    .then(() => expect(page).toHaveURL(/#procedure-1$/u))
    .then(() =>
      expect(
        article
          .getByRole("heading", {
            name: "procedure",
            level: 4,
            exact: true,
          })
          .and(article.locator("#procedure-1")),
      ).toBeInViewport(),
    )
    .then(() =>
      article
        .getByRole("link", { name: "Handle XRPC errors", exact: true })
        .click(),
    )
    .then(() => expect(page).toHaveURL(/\/docs\/how-to\/xrpc-errors\/?$/u));
});

test("following a previous guide by keyboard starts at the new article", ({
  page,
}) => {
  const title = "Read a public Bluesky profile";

  const previous = page
    .getByRole("navigation", { name: "Adjacent pages" })
    .getByRole("link", { name: title });

  const heading = page.getByRole("heading", { level: 1, name: title });

  return page
    .route(appView, (route) => route.fulfill({ json: { feed: [] } }))
    .then(() => page.goto(feedUrl))
    .then(() =>
      expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled(),
    )
    .then(() => previous.press("Enter"))
    .then(() => expect(heading).toBeFocused())
    .then(() => expect(heading).toBeInViewport())
    .then(() => page.keyboard.press("Tab"))
    .then(() =>
      expect(
        page.getByRole("link", { name: `Link to ${title}` }),
      ).toBeFocused(),
    );
});

test("readers can continue from a public profile to a feed and its stored records", ({
  page,
}) => {
  const next = page.getByRole("navigation", { name: "Adjacent pages" });

  return page
    .route(appView, (route) => route.fulfill({ json: { feed: [] } }))
    .then(() => page.goto("/"))
    .then(() =>
      page.getByRole("link", { name: "How AT Protocol works" }).click(),
    )
    .then(() =>
      page
        .locator(".docs-prose")
        .getByRole("link", { name: "Read a public Bluesky profile" })
        .click(),
    )
    .then(() => next.getByRole("link", { name: "Fetch recent posts" }).click())
    .then(() => expect(page).toHaveURL(/\/docs\/tutorials\/feed\/?$/u))
    .then(() =>
      expect(
        next.getByRole("link", { name: "Read a repository record" }),
      ).toHaveAttribute("href", "/docs/how-to/read-record"),
    );
});

test("the subscription tutorial downloads the script under the name readers run", ({
  page,
}) => {
  const replay = page.getByRole("link", { name: "Download replay.mjs" });

  return page
    .goto("/docs/tutorials/subscribe")
    .then(() => {
      const download = page.waitForEvent("download");

      return replay.click().then(() => download);
    })
    .then((download) => {
      expect(download.suggestedFilename()).toBe("replay.mjs");

      return download.failure();
    })
    .then((error) => expect(error).toBeNull());
});

test("the feed hands a live post address to the record guide", ({ page }) => {
  const article = page.locator(".docs-prose");

  return page
    .route(appView, (route) => route.fulfill({ json: { feed: [{ post }] } }))
    .then(() => page.goto(feedUrl))
    .then(() => page.getByLabel("Record details for post 1").click())
    .then(() => expect(article).toContainText(post.uri))
    .then(() =>
      article.getByRole("link", { name: "read the stored post" }).click(),
    )
    .then(() =>
      expect(article).toContainText(
        "node record.mts 'PASTE_THE_POST_URI_HERE'",
      ),
    )
    .then(() => expect(article).toContainText("record.value.text"))
    .then(() => expect(article).toContainText("record.cid"));
});

test("the optional network example includes four files and its own troubleshooting steps", ({
  page,
}) => {
  const content = page.locator(".docs-prose");

  return page
    .goto("/docs")
    .then(() =>
      content.getByRole("link", { name: "two-server example" }).click(),
    )
    .then(() => expect(content).toContainText("effect-atproto@latest"))
    .then(() =>
      expect(content.locator(".code-header span.text-pretty")).toHaveText([
        "network.ts",
        "authors.ts",
        "relay.ts",
        "view.ts",
      ]),
    )
    .then(() => expect(content).toContainText("Xrpc.subscription"))
    .then(() => expect(content).toContainText("SubscriptionRef.changes"))
    .then(() => expect(content).toContainText("Stream.merge"))
    .then(() => expect(content).toContainText("index.set"))
    .then(() =>
      expect(content.locator("#troubleshoot-the-network")).toBeVisible(),
    );
});

test("the subscription leads to a runnable consumer for the same replay", ({
  page,
}) => {
  const article = page.locator(".docs-prose");

  return page
    .goto("/")
    .then(() =>
      page.getByRole("link", { name: "Follow repository changes" }).click(),
    )
    .then(() =>
      page
        .locator(".adjacent")
        .getByRole("link", {
          name: "Decode post records from repository events",
        })
        .click(),
    )
    .then(() =>
      expect(article.locator(".code-header span.text-pretty")).toHaveText(
        "apply-posts.mts",
      ),
    )
    .then(() =>
      expect(
        article.getByRole("link", { name: "download replay.mjs" }),
      ).toHaveAttribute("href", "/examples/replay.mjs"),
    );
});

test("server readers start with a handler and can use the same query from a client", ({
  page,
}) => {
  const article = page.locator(".docs-prose");

  return page
    .goto("/")
    .then(() =>
      page.getByRole("link", { name: /Serve a typed query/u }).click(),
    )
    .then(() =>
      expect(article.locator(".code-header span.text-pretty")).toHaveText([
        "query.ts",
        "server.ts",
        "client.ts",
      ]),
    )
    .then(() =>
      page
        .locator(".adjacent")
        .getByRole("link", { name: "How a client and server share a query" })
        .click(),
    )
    .then(() => expect(article).toContainText("XrpcClient.query"))
    .then(() =>
      page
        .locator(".adjacent")
        .getByRole("link", { name: "Find and call an operation" })
        .click(),
    )
    .then(() => expect(article).toContainText("Repo.listRecords"));
});

for (const [path, name] of [
  ["how-to/apply-posts", "Apply two post edits"],
  ["how-to/read-record", "Record versions"],
  ["how-to/resolve-handle", "Handle verification"],
  ["how-to/resume-consumer", "Checkpoint replay"],
  ["tutorials/stack", "Merge two streams"],
  ["tutorials/serve-query", "Request validation"],
  ["tutorials/subscribe", "Stream operator order"],
] as const) {
  test(`${name} keeps enlarged controls and event labels inside a narrow panel`, ({
    page,
  }) => {
    const widget = page.getByRole("region", { name });

    return page
      .setViewportSize({ width: 320, height: 800 })
      .then(() => page.goto("/docs/" + path))
      .then(() => expect(widget.getByRole("status")).toBeVisible())
      .then(() =>
        widget.locator(".ds-experiment-controls").evaluate((controls) => {
          const reset = controls.querySelector("button:last-child");
          const selected = controls.querySelectorAll("input:checked");

          if (!reset) return false;

          for (const choice of selected) {
            if (
              choice.getBoundingClientRect().top >
              reset.getBoundingClientRect().bottom
            )
              return false;
          }

          return true;
        }),
      )
      .then((resetFollowsChoices) => expect(resetFollowsChoices).toBe(true))
      .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
      .then(() =>
        widget.evaluate((panel) => {
          const labels = panel.querySelectorAll(
            "button, legend, .ds-options label, .marble-slot span",
          );

          const bounds = panel.getBoundingClientRect();
          const failures: Array<string> = [];

          for (const label of labels) {
            const box = label.getBoundingClientRect();

            if (!box.width) continue;

            if (
              parseFloat(getComputedStyle(label).fontSize) < 24 ||
              box.left < bounds.left ||
              box.right > bounds.right
            ) {
              failures.push(label.textContent);
            }
          }

          return { failures, overflow: panel.scrollWidth > panel.clientWidth };
        }),
      )
      .then((layout) =>
        expect(layout).toEqual({ failures: [], overflow: false }),
      );
  });
}

test("the validation outcome stays in view when the request paths stack", ({
  page,
}) => {
  const widget = page.getByRole("region", { name: "Request validation" });
  const outcome = widget.getByRole("status");
  const limit = widget.getByRole("radio", { name: "0", exact: true });

  return page
    .setViewportSize({ width: 320, height: 800 })
    .then(() => page.goto("/docs/tutorials/serve-query"))
    .then(() => page.addStyleTag({ content: "html { font-size: 200% }" }))
    .then(() => widget.evaluate((el) => el.scrollIntoView({ block: "start" })))
    .then(() => limit.press("ArrowRight"))
    .then(() =>
      expect(
        widget.getByRole("radio", { name: "1", exact: true }),
      ).toBeFocused(),
    )
    .then(() =>
      expect(outcome.getByText("Both reach the handler")).toBeInViewport({
        ratio: 1,
      }),
    )
    .then(() =>
      expect(widget.getByRole("group", { name: "curl" })).not.toBeInViewport(),
    );
});

test("the shared limit changes where curl and the SDK stop", ({ page }) => {
  const experiment = page.getByRole("region", { name: "Request validation" });
  const result = experiment.getByRole("status");
  const curl = experiment.getByRole("group", { name: "curl" });
  const sdk = experiment.getByRole("group", { name: "SDK" });

  const limit = experiment.getByRole("radio", { name: "0", exact: true });

  return page
    .setViewportSize({ width: 320, height: 800 })
    .then(() => page.goto("/docs/tutorials/serve-query"))
    .then(() => expect(limit).toBeChecked())
    .then(() => expect(experiment).toContainText("limit=0&cursor=unknown"))
    .then(() => expect(result).toContainText("Only curl sends a request"))
    .then(() => expect(result).not.toContainText("GET /xrpc/"))
    .then(() => expect(result.getByRole("group")).toHaveCount(0))
    .then(() =>
      expect(curl.locator(".request-stage span")).toHaveText([
        "Sent",
        "Rejected",
        "Skipped",
      ]),
    )
    .then(() =>
      expect(sdk.locator(".request-stage span")).toHaveText([
        "Rejected",
        "Skipped",
        "Skipped",
      ]),
    )
    .then(() => expect(curl).toContainText("HTTP 400"))
    .then(() => expect(curl).toContainText("InvalidRequest"))
    .then(() => expect(sdk).toContainText("No HTTP request"))
    .then(() => expect(sdk).toContainText("XrpcRequestError"))
    .then(() =>
      experiment.evaluate((el) => {
        const paths = el.querySelectorAll(".request-path");
        const left = paths[0]?.getBoundingClientRect();
        const right = paths[1]?.getBoundingClientRect();

        return (
          left &&
          right &&
          left.top === right.top &&
          left.right < right.left &&
          el.scrollWidth <= el.clientWidth
        );
      }),
    )
    .then((fits) => expect(fits).toBe(true))
    .then(() => limit.press("ArrowRight"))
    .then(() => expect(experiment).toContainText("limit=1&cursor=unknown"))
    .then(() => expect(result).toContainText("Both reach the handler"))
    .then(() =>
      expect(experiment.locator(".request-stage span")).toHaveText([
        "Sent",
        "Passed",
        "Rejected",
        "Sent",
        "Passed",
        "Rejected",
      ]),
    )
    .then(() => expect(curl).toContainText("InvalidCursor"))
    .then(() => expect(sdk).toContainText("HTTP 400"))
    .then(() => expect(sdk).toContainText("XrpcRemoteError"))
    .then(() =>
      experiment.getByRole("button", { name: "Reset request" }).click(),
    )
    .then(() => expect(limit).toBeChecked())
    .then(() => expect(sdk).toContainText("No HTTP request"));
});

test("both clients follow the same cursor through Bob and Alice's posts", ({
  page,
}) => {
  const experiment = page.getByRole("region", { name: "Request validation" });
  const result = experiment.getByRole("status");
  const replies = experiment.locator(".request-outcome samp");

  const choose = (name: string) =>
    experiment.getByRole("radio", { name, exact: true }).check();

  return page
    .goto("/docs/tutorials/serve-query")
    .then(() => choose("1"))
    .then(() => choose("None"))
    .then(() => expect(replies).toHaveText(["Bob", "Bob"]))
    .then(() => expect(result).toContainText("the cursor “after-bob”"))
    .then(() => expect(experiment).not.toContainText("cursor="))
    .then(() => choose("after-bob"))
    .then(() => expect(result).toContainText("The last page has one post"))
    .then(() => expect(experiment).toContainText("limit=1&cursor=after-bob"))
    .then(() => expect(replies).toHaveText(["Alice", "Alice"]))
    .then(() => choose("2"))
    .then(() => expect(replies).toHaveText(["Alice", "Alice"]))
    .then(() => choose("None"))
    .then(() => expect(replies).toHaveText(["Bob and Alice", "Bob and Alice"]));
});

test("the signed repository tutorial starts independently and covers pagination and deletion", ({
  page,
}) => {
  const article = page.locator(".docs-prose");

  return page
    .goto("/docs")
    .then(() =>
      article
        .getByRole("link", { name: "persist and verify a signed update" })
        .click(),
    )
    .then(() => expect(article).toContainText("stageDelete"))
    .then(() => expect(article).toContainText("cursor"))
    .then(() => expect(article).toContainText("mkdir signed-posts"))
    .then(() =>
      expect(article.locator(".code-header span.text-pretty")).toHaveText([
        "repo.ts",
        "setup.ts",
        "write.ts",
        "verify.ts",
        "read.ts",
      ]),
    );
});
