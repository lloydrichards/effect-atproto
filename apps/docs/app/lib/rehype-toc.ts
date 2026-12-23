import { Array as Arr, Predicate } from "effect";
import type { Element, Root } from "hast";
import { toString } from "hast-util-to-string";
import { h } from "hastscript";
import { SKIP, visit } from "unist-util-visit";

const isModuleStatement = (node: { type: string }) => node.type === "mdxjsEsm";

export const rehypeToc = () => (tree: Root) => {
  const links: Array<Element> = [];

  // Use the IDs from rehype-slug so duplicate headings get distinct links.
  visit(tree, "element", (heading, index, parent) => {
    if ("dataFootnotes" in heading.properties) return SKIP;

    const id = heading.properties["id"];

    if (
      !/^h[1-6]$/.test(heading.tagName) ||
      !Predicate.isString(id) ||
      index === undefined ||
      !parent
    ) {
      return undefined;
    }

    const title = toString(heading);
    const href = `#${encodeURIComponent(id)}`;

    // Grouped API entries put service operations one level below their class.
    if (/^h[234]$/u.test(heading.tagName)) {
      links.push(
        h("li", { dataLevel: heading.tagName }, h("a", { href }, title)),
      );
    }

    parent.children[index] = h("div.linked-heading", [
      heading,
      h("a.heading-anchor", { href, ariaLabel: `Link to ${title}` }, "#"),
    ]);

    return SKIP;
  });

  const mobileOutline = h(
    "details.docs-outline",
    { className: ["xl:hidden"] },
    [
      h("summary", "On this page"),
      h("nav", { ariaLabel: "On this page" }, h("ul", links)),
    ],
  );

  const desktopOutline = h(
    "nav.docs-outline",
    {
      ariaLabel: "On this page",
      className: [
        "hidden",
        "xl:block",
        "xl:sticky",
        "xl:top-8",
        "xl:col-start-2",
        "xl:row-start-1",
      ],
    },
    [h("p", "On this page"), h("ul", links)],
  );

  // Leave MDX imports and exports at the root, including author-defined route handles.
  const article: Element = {
    type: "element",
    tagName: "article",
    properties: { className: ["docs-prose", "typeset"] },
    children: Arr.filter(
      tree.children,
      (node): node is Element["children"][number] =>
        node.type !== "doctype" && !isModuleStatement(node),
    ),
  };

  const outline = links.length > 0 ? [mobileOutline, desktopOutline] : [];

  tree.children = [
    ...Arr.filter(tree.children, isModuleStatement),
    ...outline,
    article,
  ];
};
