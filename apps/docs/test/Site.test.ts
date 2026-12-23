import { expect, test } from "playwright/test";

const feedUrl = "/docs/tutorials/feed";
const appView = "https://public.api.bsky.app/**";

const post = {
  uri: "at://did:web:bird.example/app.bsky.feed.post/3ki5l7q2tr22b",
  cid: "bafyreidct2xaz5tzmjwoon6sgvkaagihkj6kap2n445xph6ormjmx2tzga",
  record: { text: "Bluebird at the feeder." },
};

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
    .then(() => search.press("Escape"))
    .then(() => expect(search).toHaveValue(""))
    .then(() => search.fill("XrpcClient.query"))
    .then(() => page.getByRole("link", { name: "query", exact: true }).click())
    .then(() =>
      expect(page).toHaveURL(/\/docs\/reference\/xrpcclient\/?#query$/u),
    )
    .then(() => expect(page.locator("#query")).toBeInViewport())
    .then(() =>
      expect(page.locator("article")).toContainText("readonly query:"),
    );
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
    .then(() => page.getByRole("link", { name: /Use the SDK/u }).click())
    .then(() => page.getByText("Browse documentation").click())
    .then(() =>
      page
        .getByRole("link", { name: "How two servers share a timeline" })
        .click(),
    )
    .then(() =>
      expect(page.locator(".diagram svg")).toBeVisible({ timeout: 12000 }),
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
    .then(() => expect(panel).toContainText(post.record.text))
    .then(() => panel.getByText("Inspect record").click())
    .then(() => expect(panel.getByText(post.cid)).toBeVisible())
    .then(() => panel.getByRole("button", { name: "Refresh" }).click())
    .then(() => expect(panel.getByRole("status")).toContainText("Last updated"))
    .then(() => expect(panel).toContainText(post.record.text))
    .then(() => panel.getByRole("button", { name: "Retry" }).click())
    .then(() => expect(panel).toContainText("No posts returned"))
    .then(() => expect(panel).not.toContainText(post.record.text));
});

test("the first failed read shows samples until the next successful fetch", ({
  page,
}) => {
  return page
    .route(appView, (route) => route.fulfill({ json: { feed: [{ post }] } }))
    .then(() => page.route(appView, (route) => route.abort(), { times: 1 }))
    .then(() => page.goto(feedUrl))
    .then(() =>
      expect(page.getByText("Sample posts", { exact: true })).toBeVisible(),
    )
    .then(() => page.getByRole("button", { name: "Retry" }).click())
    .then(() => expect(page.getByText(post.record.text)).toBeVisible())
    .then(() =>
      expect(page.getByText("Sample posts", { exact: true })).not.toBeVisible(),
    );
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
  const active = page.locator('.desktop-menu [aria-current="page"]');
  const block = page.locator(".code-block").first();

  return context
    .grantPermissions(["clipboard-read", "clipboard-write"])
    .then(() => page.goto("/docs/tutorials/profile/"))
    .then(() => expect(active).toHaveText("Read a Bluesky profile"))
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
