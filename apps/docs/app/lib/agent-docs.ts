import { Array as Arr, Predicate, Record, String as Text } from "effect";
import type { Code, Link, Root } from "mdast";
import { gfmToMarkdown } from "mdast-util-gfm";
import type { MdxJsxFlowElement, MdxJsxTextElement } from "mdast-util-mdx";
import {
  defaultHandlers,
  toMarkdown,
  type Handle,
  type Info,
  type State,
} from "mdast-util-to-markdown";
import { toString } from "mdast-util-to-string";
import type { Plugin } from "vite";
import sdk from "../../../../packages/atproto/package.json" with { type: "json" };
import { docsPages, pagePath, type Page } from "../docs-pages.ts";
import { siteUrl } from "../site-url.ts";

const peers = sdk.peerDependencies;

const compatibility = Arr.join(
  [
    `These examples use ${sdk.name} ${sdk.version}, Effect ${peers.effect} and Node.js ${sdk.engines.node}.`,
    "Import public SDK modules from `effect-atproto`. Reading a public profile requires no sign-in.",
    `Install the optional \`@atproto/repo@${peers["@atproto/repo"]}\` peer when providing \`SignedRepo.Repository.layer\`.`,
  ],
  "\n",
);

const isReference = (page: Page) =>
  page.slug === "reference" || Text.startsWith(page.slug, "reference/");

const markdownPath = (page: Page) => pagePath(page.slug) + ".md";
const sourcePath = (page: Page) => page.file ?? `content/${page.slug}.mdx`;

const entry = (page: Page) =>
  `- [${page.title}](${siteUrl(markdownPath(page))}): ${page.description}`;

const listing = (pages: ReadonlyArray<Page>) =>
  Arr.join(Arr.map(pages, entry), "\n");

const markdownIndex = () => {
  const sections = Arr.groupBy(docsPages, (page) => page.section);

  const lines = [
    "# effect-atproto",
    "> TypeScript SDK for AT Protocol clients and servers built with Effect. Read Bluesky data, serve XRPC operations and follow repository updates.",
    compatibility,
    ...Arr.map(
      Record.toEntries(sections),
      ([section, pages]) => `## ${section}\n\n${listing(pages)}`,
    ),
    "## Optional",
    Arr.join(
      [
        `- [Guides and examples](${siteUrl("/llms-guides.txt")}): All tutorials and guides without the API reference.`,
        `- [Complete documentation](${siteUrl("/llms-full.txt")}): All guides and API modules in one file.`,
        "- [Upgrade guide](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/GUIDE.md#upgrade-from-011): Migrate imports and calls from 0.1.1.",
        "- [Release notes](https://github.com/lloydrichards/effect-atproto/blob/main/packages/atproto/CHANGELOG.md): Check which release introduced a change.",
      ],
      "\n",
    ),
  ];

  return Arr.join(lines, "\n\n") + "\n";
};

const interactiveDescriptions = new Map([
  [
    "BlueskyFeed",
    "The live example calls `app.bsky.feed.getAuthorFeed` for `bsky.app`. The program and sample output below show the same request without the browser panel.",
  ],
  [
    "CheckpointReplay",
    "On reconnect, receiving the saved event again must leave the stored post unchanged.",
  ],
  [
    "CommitReplay",
    "If any required block is missing, reject the whole commit before applying the pending changes.",
  ],
  [
    "HandleResolution",
    "A DID document that claims a different handle fails the verification step.",
  ],
  [
    "RecordVersions",
    "Compare both versions by URI and CID. A new CID at the same URI indicates an edit.",
  ],
  [
    "RequestValidation",
    "Compare a well-formed but unknown cursor with an invalid request that fails validation before the handler runs.",
  ],
  [
    "StreamMerge",
    "Each subscriber receives events from both upstream servers through one merged stream.",
  ],
  [
    "StreamOperators",
    "Taking one event before filtering can leave the consumer with no match. Filter first to get the first matching event.",
  ],
]);

const renderComponent = (
  node: MdxJsxFlowElement | MdxJsxTextElement,
  state: State,
  info: Info,
) => {
  const label = Text.trim(toString(node));

  switch (node.name) {
    case null:
    case "span":
      return "";
    case "summary":
      return "### " + label;
    case "details":
    case "div":
      return node.type === "mdxJsxFlowElement"
        ? state.containerFlow(node, info)
        : state.containerPhrasing(node, info);
    case "Terminal":
      return (
        "```text\n" + Text.replace(label, /^`([\s\S]*)`$/u, "$1") + "\n```"
      );
    case "ApiIndex":
      return listing(
        Arr.filter(docsPages, (page) =>
          Text.startsWith(page.slug, "reference/"),
        ),
      );
    case "a": {
      for (const attr of node.attributes) {
        if (
          attr.type === "mdxJsxAttribute" &&
          attr.name === "href" &&
          Predicate.isString(attr.value)
        )
          return `[${label}](${new URL(attr.value, siteUrl("/")).href})`;
      }
    }
  }

  return interactiveDescriptions.get(node.name);
};

interface ArticleFile {
  path: string;
  fail(reason: string): never;
}

const markdown = (tree: Root, path: string, file: ArticleFile) => {
  const component: Handle = (
    node: MdxJsxFlowElement | MdxJsxTextElement,
    _parent,
    state: State,
    info: Info,
  ) =>
    renderComponent(node, state, info) ??
    file.fail(`Missing Markdown for <${node.name} />`);

  const body = toMarkdown(tree, {
    extensions: [gfmToMarkdown()],
    bullet: "-",
    handlers: {
      mdxjsEsm: () => "",
      mdxJsxFlowElement: component,
      mdxJsxTextElement: component,
      code(node: Code, parent, state, info) {
        if (node.lang === "mermaid") {
          const title = /^\s*accTitle:\s*(.+)$/mu.exec(node.value)?.[1];

          const description = /^\s*accDescr:\s*(.+)$/mu.exec(node.value)?.[1];

          if (!title || !description)
            return file.fail("Mermaid requires accTitle and accDescr");

          return `**${title}**\n\n${description}`;
        }

        return defaultHandlers.code(node, parent, state, info);
      },
      link(node: Link, parent, state, info) {
        if (!/^\/docs(?:\/|#|$)|^#/u.test(node.url))
          return defaultHandlers.link(node, parent, state, info);
        const target = new URL(node.url, siteUrl(path));
        target.pathname += ".md";

        return defaultHandlers.link(
          { ...node, url: target.href },
          parent,
          state,
          info,
        );
      },
    },
  });

  return Text.trim(body) + "\n\nSource: " + siteUrl(path) + "\n";
};

// Capture the MDX tree after example expansion, before highlighting and SVG rendering.
export const createAgentDocs = () => {
  const paths = new Map(
    Arr.map(
      docsPages,
      (page) => [sourcePath(page), pagePath(page.slug)] as const,
    ),
  );

  const pages = new Map<string, string>();

  const remark = () => (tree: Root, file: ArticleFile) => {
    const key = Text.replace(file.path, /^.*[/\\]app[/\\]/u, "");
    const path = paths.get(Text.replace(key, /\\/gu, "/"));

    if (path) pages.set(path, markdown(tree, path, file));
  };

  const plugin: Plugin = {
    name: "docs-agent-markdown",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle() {
      const emit = (fileName: string, source: string) =>
        this.emitFile({ type: "asset", fileName, source });

      const sourceFor = (page: Page) =>
        pages.get(pagePath(page.slug)) ??
        this.error("Missing Markdown for " + sourcePath(page));

      const bundle = (entries: ReadonlyArray<Page>) =>
        Arr.join([compatibility, ...Arr.map(entries, sourceFor)], "\n\n");

      for (const page of docsPages) {
        emit(Text.slice(markdownPath(page), 1), sourceFor(page));
      }

      emit("llms.txt", markdownIndex());
      emit("llms-full.txt", bundle(docsPages));
      emit(
        "llms-guides.txt",
        bundle(Arr.filter(docsPages, (page) => !isReference(page))),
      );
    },
  };

  return { remark, plugin };
};
