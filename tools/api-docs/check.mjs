import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import {
  Array as Arr,
  Console,
  Effect,
  FileSystem,
  String as Text,
} from "effect";
import { parse } from "parse5";
import modules from "../../apps/docs/app/content/reference/generated/index.json" with { type: "json" };
import { docsPages, pagePath } from "../../apps/docs/app/docs-pages.ts";

const root = "apps/docs/dist/client";
const origin = "https://docs.invalid";

function inspect(html) {
  const ids = new Set();
  const links = new Set();
  const syntax = { light: new Set(), dark: new Set() };
  let headings = 0;

  function visit(node) {
    if (node.tagName === "h1") headings++;

    Arr.forEach(node.attrs ?? [], ({ name, value }) => {
      if (name === "id") ids.add(value);

      if (name === "href" || name === "src") links.add(value);

      if (node.tagName === "span" && name === "style") {
        for (const [, mode, color] of Text.matchAll(
          value,
          /--shiki-(light|dark):\s*([^;]+)/gu,
        )) {
          syntax[mode].add(color);
        }
      }
    });

    Arr.forEach(node.childNodes ?? [], visit);
  }

  visit(parse(html));

  return { ids, links, headings, syntax };
}

// WCAG relative luminance for opaque sRGB colors.
function luminance(color) {
  const rgba = Bun.color(color, "[rgba]");

  if (rgba?.[3] !== 255)
    throw new Error(`Expected an opaque syntax color, got ${color}`);

  const [red, green, blue] = Arr.map(rgba, (byte) => {
    const channel = byte / 255;

    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function checkSyntax(pages, css) {
  const card =
    /--color-card:\s*light-dark\(\s*(#[\da-f]+),\s*(#[\da-f]+)\s*\)/iu.exec(
      css,
    );

  if (!card)
    return ["Cannot find the light and dark card colors in the shared theme"];

  function checkTheme(mode, background) {
    const surface = luminance(background);

    const colors = new Map(
      Arr.flatMap([...pages], ([route, page]) =>
        Arr.map([...page.syntax[mode]], (color) => [color, route]),
      ),
    );

    if (!colors.size) return [`No ${mode} syntax colors in the rendered docs`];

    return Arr.flatMap([...colors], ([color, route]) => {
      const text = luminance(color);

      const ratio =
        (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);

      return ratio >= 4.5
        ? []
        : [
            `${route}: ${mode} syntax ${color} on ${background} has ${ratio.toFixed(2)}:1 contrast, expected at least 4.5:1`,
          ];
    });
  }

  return [...checkTheme("light", card[1]), ...checkTheme("dark", card[2])];
}

function checkLink(route, link, pages, assets) {
  const target = URL.parse(link, origin + route);

  if (!target) return `${route}: invalid URL ${link}`;

  if (target.origin !== origin) return undefined;

  const path = Text.replace(target.pathname, /\/(index\.html)?$/u, "") || "/";

  const page = pages.get(path);

  if (!page && assets.has(path)) return undefined;

  if (!page) return `${route}: missing destination ${link}`;

  if (
    target.hash &&
    !page.ids.has(decodeURIComponent(Text.slice(target.hash, 1)))
  )
    return `${route}: missing fragment ${link}`;

  return undefined;
}

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* fs.glob("**/*", { root });
  const assets = new Set(Arr.map(files, (file) => "/" + file));

  const pages = new Map(
    yield* Effect.forEach(
      Arr.filter(files, (file) => /(^|\/)index\.html$/u.test(file)),
      (file) =>
        fs
          .readFileString(`${root}/${file}`)
          .pipe(
            Effect.map((html) => [
              Text.replace("/" + file, /\/index\.html$/u, "") || "/",
              inspect(html),
            ]),
          ),
    ),
  );

  const routes = ["/", ...Arr.map(docsPages, ({ slug }) => pagePath(slug))];

  const missing = Arr.filter(routes, (route) => !pages.has(route));
  const reference = pages.get("/docs/reference");

  const members = Arr.flatMap(modules, ({ slug, symbols }) =>
    Arr.map(symbols, ({ id }) => pagePath(slug) + "#" + id),
  );

  const missingMembers = Arr.filter(
    members,
    (href) => !reference?.links.has(href),
  );

  const theme = yield* fs.readFileString(
    "packages/design-system/src/theme.css",
  );

  const errors = [
    ...checkSyntax(pages, theme),
    ...Arr.map(missing, (route) => "Missing prerendered page " + route),
    ...Arr.map(missingMembers, (link) => "Missing API index link " + link),
    ...Arr.flatMap([...pages], ([route, page]) => {
      const issues = Arr.filter(
        Arr.map([...page.links], (link) =>
          checkLink(route, link, pages, assets),
        ),
        Boolean,
      );

      if (page.headings !== 1)
        issues.push(`${route}: expected one h1, found ${page.headings}`);

      return issues;
    }),
  ];

  if (errors.length) return yield* Effect.fail(Arr.join(errors, "\n"));

  return yield* Console.log(
    `Checked ${pages.size} prerendered pages, links, heading anchors and syntax contrast in both themes.`,
  );
});

BunRuntime.runMain(run.pipe(Effect.provide(BunFileSystem.layer)));
