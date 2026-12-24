import serverless from "@sparticuz/chromium";
import { Array as Arr, String as Text } from "effect";
import type { Element, Root } from "hast";
import { toString } from "hast-util-to-string";
import type { Mermaid, MermaidConfig } from "mermaid";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { visit } from "unist-util-visit";
import { loadEnv } from "vite";

declare const mermaid: Mermaid;

const fontFamily = "Inter Variable, Inter Fallback, sans-serif";

const font = fileURLToPath(
  import.meta
    .resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"),
);

const script = fileURLToPath(
  import.meta.resolve("mermaid/dist/mermaid.min.js"),
);

const config = (wide: boolean): MermaidConfig => ({
  startOnLoad: false,
  deterministicIds: true,
  theme: "base",
  securityLevel: "strict",
  suppressErrorRendering: true,
  fontFamily,
  htmlLabels: false,
  look: "classic",
  flowchart: {
    minNodeWidth: 0,
    padding: wide ? 12 : 8,
    nodeSpacing: wide ? 70 : 36,
    wrappingWidth: wide ? 220 : 200,
    rankSpacing: 44,
  },
  themeVariables: {
    actorBkg: "var(--color-card)",
    actorBorder: "var(--color-border)",
    actorTextColor: "var(--color-foreground)",
    actorLineColor: "var(--color-muted-foreground)",
    signalColor: "var(--color-primary)",
    signalTextColor: "var(--color-foreground)",
    noteBkgColor: "var(--color-lavender)",
    noteBorderColor: "var(--color-border)",
    noteTextColor: "var(--color-ink)",
  },
  sequence: {
    actorFontFamily: fontFamily,
    actorFontWeight: 700,
    messageFontFamily: fontFamily,
    messageFontWeight: 550,
    noteFontFamily: fontFamily,
    noteFontWeight: 700,
    diagramMarginX: 8,
    width: wide ? 128 : 92,
    height: 44,
    actorMargin: wide ? 68 : 22,
    wrapPadding: wide ? 10 : 6,
    mirrorActors: false,
  },
});

// Vercel has no Playwright browser cache. Extract its binary once per build.
const executable =
  loadEnv("production", ".", "VERCEL")["VERCEL"] === "1"
    ? serverless.executablePath()
    : undefined;

const launch = () =>
  executable
    ? executable.then((executablePath) =>
        chromium.launch({ executablePath, args: serverless.args }),
      )
    : chromium.launch();

// Measure labels with the same font as the article, entirely offline.
const loadRenderer = (page: Page) =>
  page
    .route("https://docs.invalid/inter.woff2", (route) =>
      route.fulfill({
        path: font,
        contentType: "font/woff2",
        headers: { "Access-Control-Allow-Origin": "*" },
      }),
    )
    .then(() =>
      page.addStyleTag({
        // Mermaid also probes sans-serif, which can be absent on Vercel.
        content: `
          @font-face {
            font-family: "Inter Variable";
            font-weight: 100 900;
            src: url(https://docs.invalid/inter.woff2);
          }
          svg text { font-family: "Inter Variable" !important; }
        `,
      }),
    )
    .then(() => page.addScriptTag({ path: script }))
    .then(() =>
      page
        .locator("body")
        .evaluate((body) =>
          body.ownerDocument.fonts
            .load('700 16px "Inter Variable"')
            .then((): void => undefined),
        ),
    );

const render = (page: Page, source: string, index: number, wide: boolean) =>
  page.evaluate(
    ({ chart, id, settings }) => {
      mermaid.initialize(settings);

      return mermaid.render(id, chart).then(({ svg }) => {
        const { body } = new DOMParser().parseFromString(svg, "text/html");
        const diagram = body.querySelector("svg");
        const title = diagram?.querySelector("title")?.textContent;
        const description = diagram?.querySelector("desc")?.textContent;

        // Read the authored summary once, without reciting each arrow and node.
        if (title && description) diagram.setAttribute("role", "img");

        return { svg: body.innerHTML, title, description };
      });
    },
    {
      chart: source,
      id: `diagram-${index}-${wide ? "wide" : "compact"}`,
      settings: config(wide),
    },
  );

const compile = (page: Page, node: Element, index: number) => {
  const chart = Text.trim(toString(node));

  return render(page, chart, index, false).then((compact) =>
    render(page, chart, index, true).then((wide) => {
      node.tagName = "mermaid";
      node.properties = {
        compact: compact.svg,
        wide: wide.svg,
        title: compact.title,
        description: compact.description,
        source: compact.description ? undefined : chart,
        kind: /^flowchart\b/u.test(chart) ? "Flowchart" : "Sequence diagram",
      };
      node.children = [];
    }),
  );
};

export const rehypeMermaid = () => (tree: Root) => {
  const blocks: Array<Element> = [];

  visit(tree, "element", (node) => {
    const code = node.children[0];

    if (
      node.tagName !== "pre" ||
      code?.type !== "element" ||
      code.tagName !== "code"
    )
      return;
    const classes = code.properties["className"];

    if (Arr.isArray(classes) && Arr.contains(classes, "language-mermaid"))
      blocks.push(node);
  });

  if (blocks.length === 0) return undefined;

  return launch().then((browser) =>
    browser
      .newPage({ offline: true })
      .then((page) => {
        let work = loadRenderer(page);

        for (const [index, node] of blocks.entries()) {
          work = work.then(() => compile(page, node, index));
        }

        return work;
      })
      .finally(() => browser.close()),
  );
};
