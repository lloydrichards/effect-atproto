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
import { createUnifont, providers } from "unifont";
import { defineConfig } from "vite";
import { docsPages, pagePath } from "./app/docs-pages.ts";
import { siteUrl } from "./app/site-url.ts";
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
      name: "docs-sitemap",
      applyToEnvironment: (environment) => environment.name === "client",
      generateBundle() {
        const paths = [
          "/",
          ...Arr.map(docsPages, ({ slug }) => pagePath(slug)),
        ];

        const entries = Arr.map(
          paths,
          (path) => `  <url><loc>${siteUrl(path)}</loc></url>`,
        );

        this.emitFile({
          type: "asset",
          fileName: "sitemap.xml",
          source: Arr.join(
            [
              '<?xml version="1.0" encoding="UTF-8"?>',
              '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
              ...entries,
              "</urlset>",
              "",
            ],
            "\n",
          ),
        });

        this.emitFile({
          type: "asset",
          fileName: "robots.txt",
          source: `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl("/sitemap.xml")}\n`,
        });
      },
    },
    {
      name: "docs-inter-preload",
      enforce: "pre",
      resolveId(id) {
        if (id !== "virtual:inter-latin?url") return null;

        // Read the same installed stylesheet as the app. Vite fingerprints
        // the selected file for both the preload and the CSS declaration.
        const local = providers.npm({
          remote: false,
          readFile: (path) => this.fs.readFile(path, { encoding: "utf8" }),
          exists: (path) => this.fs.stat(path).then((stat) => stat.isFile()),
        });

        return createUnifont([local])
          .then((resolver) =>
            resolver.resolveFont("Inter Variable", {
              subsets: ["latin"],
              formats: ["woff2"],
              options: {
                npm: {
                  package: "@fontsource-variable/inter",
                  file: "index.css",
                },
              },
            }),
          )
          .then(({ fonts }) => {
            const source = fonts[0]?.src[0];

            if (!source || !("url" in source)) {
              return this.error(
                "Missing local Inter Latin font for the docs preload.",
              );
            }

            return fileURLToPath(source.url) + "?url";
          });
      },
    },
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
