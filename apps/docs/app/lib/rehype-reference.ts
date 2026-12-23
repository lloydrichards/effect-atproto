import { Array as Arr, String as Text } from "effect";
import type { Root } from "hast";
import { toString } from "hast-util-to-string";
import { h } from "hastscript";

// Attach docgen labels to the highlighted blocks before the outline wraps the article.
export const rehypeReference = () => (tree: Root, file: { path: string }) => {
  if (!/[/\\]reference[/\\]generated[/\\]/u.test(file.path)) return;

  const blocks = Arr.filter(
    tree.children,
    (node) => node.type !== "text" || Text.trim(node.value) !== "",
  );

  for (let index = blocks.length - 2; index >= 0; index--) {
    const label = blocks[index];
    const block = blocks[index + 1];

    if (
      label?.type !== "element" ||
      label.tagName !== "p" ||
      block?.type !== "element"
    )
      continue;
    const marker = label.children[0];

    if (marker?.type !== "element" || marker.tagName !== "strong") continue;

    const title = toString(label);

    if (title === "Gotchas" && block.tagName === "p") {
      blocks.splice(index, 2, h("callout", { title }, [block]));
      continue;
    }

    const pre = block.children[0];

    if (
      block.tagName !== "figure" ||
      pre?.type !== "element" ||
      pre.tagName !== "pre"
    )
      continue;

    if (title === "Signature") {
      const lines = Text.split(toString(pre), "\n").length;

      if (lines > 12) pre.properties["data-signature-lines"] = lines;
    } else if (!/^Example(?: \(.+\))?$/u.test(title)) continue;

    pre.properties["data-title"] = title;
    blocks.splice(index, 1);
  }

  tree.children = blocks;
};
