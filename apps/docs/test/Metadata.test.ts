import { getTransformedRoutes, isHandler } from "@vercel/routing-utils";
import { Array as Arr, Order, String as Text } from "effect";
import { expect, test } from "playwright/test";
import { docsPages, pagePath } from "../app/docs-pages";
import vercel from "../vercel.json" with { type: "json" };

const origin = "https://effect-atproto.lloydrichards.dev";

const routes = [
  {
    path: "/",
    title: "AT Protocol SDK",
    description: expect.stringMatching(/typed AT Protocol clients/u),
  },
  ...Arr.map(docsPages, ({ slug, title, description }) => ({
    path: pagePath(slug),
    title,
    description,
  })),
];

const image = "/social-card.png";

function readHead(head: Element) {
  return {
    title: head.ownerDocument.title,
    canonical: Array.from(
      head.querySelectorAll('link[rel="canonical"]'),
      (link) => link.getAttribute("href"),
    ),
    markdown: Array.from(
      head.querySelectorAll('link[rel="alternate"][type="text/markdown"]'),
      (link) => link.getAttribute("href"),
    ),
    index: Array.from(
      head.querySelectorAll('link[rel="describedby"]'),
      (link) => link.getAttribute("href"),
    ),
    description: Array.from(
      head.querySelectorAll<HTMLMetaElement>('meta[name="description"]'),
      (tag) => tag.content,
    ),
    tags: Array.from(
      head.querySelectorAll<HTMLMetaElement>(
        'meta[property^="og:"], meta[name^="twitter:"]',
      ),
      (tag) => [tag.getAttribute("property") ?? tag.name, tag.content],
    ),
  };
}

test.describe("prerendered previews", () => {
  test.use({ javaScriptEnabled: false });

  for (const route of routes) {
    const { path } = route;

    test(path, ({ page }) =>
      page
        .goto(path)
        .then(() => page.locator("head").evaluate(readHead))
        .then(({ title, canonical, description, tags, markdown, index }) => {
          expect(title).toContain("effect-atproto");
          expect(title).toContain(route.title);
          expect(canonical).toEqual([origin + path]);
          expect(index).toEqual([origin + "/llms.txt"]);
          expect(markdown).toEqual(path === "/" ? [] : [origin + path + ".md"]);
          expect(description).toEqual([route.description]);
          expect(description[0]).toMatch(/\S/u);

          expect(tags).toEqual(
            expect.arrayContaining([
              ["og:title", title],
              ["og:url", origin + path],
              ["og:type", path === "/" ? "website" : "article"],
              ["og:description", description[0]],
              ["og:image", origin + image],
              ["og:image:width", "1200"],
              ["og:image:height", "630"],
              ["og:image:alt", expect.stringMatching(/\S/u)],
              ["twitter:card", "summary_large_image"],
              ["twitter:title", title],
              ["twitter:description", description[0]],
              ["twitter:image", origin + image],
            ]),
          );
        }),
    );
  }
});

test("API module previews stay within 160 characters", () => {
  const modules = Arr.filter(docsPages, ({ slug }) =>
    Text.startsWith(slug, "reference/"),
  );

  expect(modules.length).toBeGreaterThan(0);

  for (const { slug, description } of modules) {
    expect(description.length, slug).toBeLessThanOrEqual(160);
  }
});

test("Vercel permanently redirects each index.html to its canonical path in one hop", () => {
  const config = getTransformedRoutes(vercel);

  expect(config.error).toBeNull();

  function redirect(path: string) {
    for (const rule of config.routes ?? []) {
      if (isHandler(rule) || !rule.headers?.["Location"]) continue;

      const pattern = new RegExp(rule.src, "u");

      if (pattern.test(path)) {
        return {
          status: rule.status,
          location: Text.replace(path, pattern, rule.headers["Location"]),
        };
      }
    }

    return undefined;
  }

  for (const { path } of routes) {
    const filename = path === "/" ? "/index.html" : path + "/index.html";

    expect(redirect(filename), filename).toEqual({
      status: 308,
      location: path,
    });
    expect(redirect(path), path).toBeUndefined();
  }
});

test("Vercel identifies Markdown copies with their canonical HTML page", () => {
  const config = getTransformedRoutes(vercel);

  expect(config.error).toBeNull();

  for (const { slug } of docsPages) {
    const path = pagePath(slug);
    const markdown = path + ".md";

    const headers = Arr.flatMap(config.routes ?? [], (rule) => {
      if (isHandler(rule) || !rule.headers?.["Link"]) return [];

      const pattern = new RegExp(rule.src, "u");

      if (!pattern.test(markdown)) return [];

      expect(pattern.test(path)).toBe(false);

      return [
        {
          type: rule.headers["Content-Type"],
          canonical: Text.replace(markdown, pattern, rule.headers["Link"]),
        },
      ];
    });

    expect(headers).toEqual([
      {
        type: "text/markdown; charset=utf-8",
        canonical: `<${origin}${path}>; rel="canonical"`,
      },
    ]);
  }
});

test("the shared card is a 1200 × 630 PNG", ({ page }) =>
  page
    .goto(image)
    .then((response) => {
      expect(response?.headers()["content-type"]).toBe("image/png");

      return page
        .locator("img")
        .evaluate((img: HTMLImageElement) => [
          img.naturalWidth,
          img.naturalHeight,
        ]);
    })
    .then((size) => expect(size).toEqual([1200, 630])));

test("robots.txt points to a sitemap of canonical pages only", ({
  page,
  request,
}) =>
  request
    .get("/robots.txt")
    .then((response) => response.text())
    .then((robots) => {
      expect(robots).toContain(`Sitemap: ${origin}/sitemap.xml`);

      return request.get("/sitemap.xml");
    })
    .then((response) => response.text())
    .then((xml) =>
      page.evaluate((source) => {
        const sitemap = new DOMParser().parseFromString(
          source,
          "application/xml",
        );

        return Array.from(
          sitemap.getElementsByTagNameNS(
            "http://www.sitemaps.org/schemas/sitemap/0.9",
            "loc",
          ),
          (loc) => loc.textContent,
        );
      }, xml),
    )
    .then((urls) =>
      expect(Arr.sort(urls, Order.String)).toEqual(
        Arr.sort(
          Arr.map(routes, ({ path }) => origin + path),
          Order.String,
        ),
      ),
    ));

test("navigation replaces the homepage preview and keeps search terms out of the canonical URL", ({
  page,
}) => {
  const canonical = page.locator('head link[rel="canonical"]');
  const reference = origin + "/docs/reference";

  return page
    .goto("/")
    .then(() =>
      page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "API reference" })
        .click(),
    )
    .then(() => expect(page).toHaveTitle("API reference | effect-atproto"))
    .then(() =>
      expect(page.locator('head meta[name="description"]')).toHaveAttribute(
        "content",
        /Search effect-atproto/u,
      ),
    )
    .then(() => page.getByRole("searchbox").fill("Repo"))
    .then(() => expect(page).toHaveURL(/\?q=Repo/u))
    .then(() => expect(canonical).toHaveAttribute("href", reference))
    .then(() =>
      expect(page.locator('head meta[property="og:url"]')).toHaveAttribute(
        "content",
        reference,
      ),
    );
});
