import { Array as Arr, Order } from "effect";
import { expect, test } from "playwright/test";
import { docsPages, pagePath } from "../app/docs-pages";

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
        .then(({ title, canonical, description, tags }) => {
          expect(title).toContain("effect-atproto");
          expect(title).toContain(route.title);
          expect(canonical).toEqual([origin + path]);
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
