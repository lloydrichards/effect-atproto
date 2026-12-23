import { BunFileSystem, BunRuntime } from "@effect/platform-bun";
import {
  Array as Arr,
  Console,
  Effect,
  FileSystem,
  String as Text,
} from "effect";
import { parse } from "parse5";
import { docsPages } from "../../apps/docs/app/docs-pages.ts";

const root = "apps/docs/dist/client";
const origin = "https://docs.invalid";

function inspect(html) {
  const ids = new Set();
  const links = new Set();
  let headings = 0;

  function visit(node) {
    if (node.tagName === "h1") headings++;

    Arr.forEach(node.attrs ?? [], ({ name, value }) => {
      if (name === "id") ids.add(value);

      if (name === "href" || name === "src") links.add(value);
    });

    Arr.forEach(node.childNodes ?? [], visit);
  }

  visit(parse(html));

  return { ids, links, headings };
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

  const routes = [
    "/",
    "/docs",
    ...Arr.map(docsPages, ({ slug }) => "/docs/" + slug),
  ];

  const missing = Arr.filter(routes, (route) => !pages.has(route));
  const reference = pages.get("/docs/reference");

  const members = Arr.map(
    ["query", "procedure", "subscribe", "layer"],
    (member) => "/docs/reference/xrpcclient#" + member,
  );

  const missingMembers = Arr.filter(
    members,
    (href) => !reference?.links.has(href),
  );

  const errors = [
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
    `Checked ${pages.size} prerendered pages, their links and heading anchors.`,
  );
});

BunRuntime.runMain(run.pipe(Effect.provide(BunFileSystem.layer)));
