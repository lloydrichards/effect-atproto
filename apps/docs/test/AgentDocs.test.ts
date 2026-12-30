import { Array as Arr, Order, String as Text } from "effect";
import { expect, test, type APIRequestContext } from "playwright/test";
import sdk from "../../../packages/effect-atproto/package.json" with { type: "json" };
import { docsPages, pagePath } from "../app/docs-pages";

const host = "https://effect-atproto.lloydrichards.dev";

const getText = (request: APIRequestContext, path: string) =>
  request.get(path, { maxRedirects: 0 }).then((response) => {
    expect(response.status(), path).toBe(200);

    const mime = Text.endsWith(path, ".md") ? "text/markdown" : "text/plain";

    expect(response.headers()["content-type"], path).toContain(mime);

    return response.text();
  });

const urls = Arr.map(docsPages, ({ slug }) => host + pagePath(slug) + ".md");

const captures = (source: string, pattern: RegExp) =>
  Arr.map([...Text.matchAll(source, pattern)], (match) => match[1] ?? "");

const sources = (bundle: string) => captures(bundle, /^Source: (\S+)$/gmu);

test("the agent index points to each current guide and module once", ({
  request,
}) =>
  getText(request, "/llms.txt").then((index) => {
    expect(index).toMatch(/^# effect-atproto\n\n> /u);
    expect(index).toContain(sdk.version);
    expect(index).toContain(sdk.engines.node);
    expect(index).toContain(sdk.peerDependencies.effect);
    expect(index).toContain(
      "@atproto/repo@" + sdk.peerDependencies["@atproto/repo"],
    );

    const links = captures(index, /^- \[.+?\]\((https:\/\/[^)]+)\): .+$/gmu);

    expect(
      Arr.sort(
        Arr.filter(links, (url) => Text.startsWith(url, host)),
        Order.String,
      ),
    ).toEqual(
      Arr.sort(
        [...urls, host + "/llms-full.txt", host + "/llms-guides.txt"],
        Order.String,
      ),
    );
  }));

test("the guides bundle excludes API pages and the full bundle includes every article", ({
  request,
}) =>
  getText(request, "/llms-full.txt").then((full) =>
    getText(request, "/llms-guides.txt").then((guides) => {
      const all = Arr.map(docsPages, (page) => host + pagePath(page.slug));

      expect(sources(full)).toEqual(all);
      expect(sources(guides)).toEqual(
        Arr.filter(all, (url) => !Text.includes(url, "/docs/reference")),
      );
      expect(full).toContain("declare const query:");
      expect(guides).toContain("XrpcClient.query(");
      expect(guides).not.toContain("declare const query:");
    }),
  ));

test.describe("Markdown articles without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const { slug } of docsPages) {
    const path = pagePath(slug);

    test(path, ({ page, request }) =>
      page
        .goto(path)
        .then(() => getText(request, path + ".md"))
        .then((markdown) => {
          expect(markdown).toMatch(/^# \S/u);
          expect(markdown).toContain("Source: " + host + path + "\n");
          expect(markdown).not.toMatch(
            /<\/?(?:span|Terminal|CodeExample|ApiIndex|details|summary|div|svg)\b|^import .*components\/|^```mermaid|\]\(\//mu,
          );

          const links = captures(
            markdown,
            /\]\((https?:\/\/[^)#]+)(?:#[^)]*)?\)/gu,
          );

          const internal = Arr.filter(links, (link) =>
            Text.startsWith(link, host + "/docs"),
          );

          for (const link of internal) expect(urls).toContain(link);

          return page
            .locator(
              ".docs-prose pre[data-language] code, .terminal pre, .diagram > p",
            )
            .allTextContents()
            .then((examples) => {
              for (const example of examples)
                expect(markdown).toContain(Text.trimEnd(example));
            });
        }),
    );
  }
});

test("the exports include the runnable feed, replay download and API module directory", ({
  request,
}) =>
  getText(request, "/docs/tutorials/feed.md")
    .then((feed) => {
      expect(feed).toContain('ts file="feed.ts"');
      expect(feed).toContain("export const params = {");
      expect(feed).toContain("Posts returned 1");
    })
    .then(() => getText(request, "/docs/how-to/resume-consumer.md"))
    .then((replay) => {
      expect(replay).toContain(host + "/examples/replay.mjs");
      expect(replay).toContain("Skipped duplicate 3");
    })
    .then(() => getText(request, "/docs/reference.md"))
    .then((reference) => {
      const modules = Arr.filter(urls, (url) =>
        Text.includes(url, "/docs/reference/"),
      );

      for (const url of modules) expect(reference).toContain(url);
    })
    .then(() => getText(request, "/docs/reference/xrpcclient.md"))
    .then((client) =>
      expect(client).toContain(host + "/docs/reference/xrpc.md#query"),
    ));
