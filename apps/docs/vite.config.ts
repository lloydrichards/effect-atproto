import { Array as Arr, String as Text } from "effect";
import { fileURLToPath } from "node:url";
import mdxMermaid from "mdx-mermaid";
import mdx from "@mdx-js/rollup";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { rehypePrettyCode } from "rehype-pretty-code";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import githubDark from "shiki/themes/github-dark.mjs";
import githubLight from "shiki/themes/github-light.mjs";
import type { ShikiTransformer } from "shiki";
import { defineConfig } from "vite";
import { rehypeReference } from "./app/lib/rehype-reference.ts";
import { rehypeToc } from "./app/lib/rehype-toc.ts";

const configureMdx = (
  ...remarkPlugins: NonNullable<
    NonNullable<Parameters<typeof mdx>[0]>["remarkPlugins"]
  >
) =>
  mdx({
    providerImportSource: "@mdx-js/react",
    remarkPlugins,
    rehypePlugins: [
      rehypeSlug,
      [
        rehypePrettyCode,
        {
          // Keep parameter names and comments legible on the shared card surfaces.
          theme: {
            light: {
              ...githubLight,
              colorReplacements: { "#e36209": "#ad4607" },
            },
            dark: {
              ...githubDark,
              colorReplacements: { "#6a737d": "#a2aabd" },
            },
          },
          // Preserve empty lines without inserting spaces into copied examples.
          grid: false,
          defaultColor: false,
          keepBackground: false,
          transformers: [
            {
              pre(node) {
                const { __raw: meta = "" } = this.options.meta ?? {};
                const file = /^file="([\w-]+\.m?ts)"/u.exec(meta)?.[1];

                if (file) node.properties["data-title"] = file;
              },
            } satisfies ShikiTransformer,
          ],
        },
      ],
      rehypeReference,
      rehypeToc,
    ],
  });

const docsMdx = configureMdx(remarkGfm, mdxMermaid);

export default defineConfig({
  plugins: [
    {
      name: "docs-example-source",
      enforce: "pre",
      transform(code, id) {
        if (!Text.endsWith(id, ".mdx")) return null;

        // Expand the tutorial's runnable file before MDX highlights its fences.
        const example = /^<CodeExample file="([\w-]+\.m?ts)" \/>$/mu.exec(code);

        if (!example) return null;

        const [tag, file] = example;

        const path = fileURLToPath(
          new URL(`./app/examples/${file}`, import.meta.url),
        );

        this.addWatchFile(path);

        return this.fs.readFile(path, { encoding: "utf8" }).then((source) => {
          const fence = Arr.join(
            ['```ts file="' + file + '"', Text.trimEnd(source), "```"],
            "\n",
          );

          return Arr.join(Text.split(code, tag), fence);
        });
      },
    },
    docsMdx,
    tailwindcss(),
    reactRouter(),
  ],
  resolve: { tsconfigPaths: true },
});
