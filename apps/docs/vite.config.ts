import mdxMermaid from "mdx-mermaid";
import mdx from "@mdx-js/rollup";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { rehypePrettyCode } from "rehype-pretty-code";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import githubDark from "shiki/themes/github-dark.mjs";
import githubLight from "shiki/themes/github-light.mjs";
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
          defaultColor: false,
          keepBackground: false,
        },
      ],
      rehypeReference,
      rehypeToc,
    ],
  });

const docsMdx = configureMdx(remarkGfm, mdxMermaid);

export default defineConfig({
  plugins: [docsMdx, tailwindcss(), reactRouter()],
  resolve: { tsconfigPaths: true },
});
