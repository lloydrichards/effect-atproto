# Effect × AT Protocol docs

Run `bun run docs:dev` at the workspace root and open [the local docs](http://localhost:5175/). The site runs without the demo stack.

Run `bun run docs:build` to prerender all routes. Serve `apps/docs/dist/client` from a static host with directory indexes. To check the production build locally, run `bun run docs:preview` and open [the preview](http://127.0.0.1:4175/).

## Add a page

1. Choose one purpose for the page. Write a tutorial, a how-to guide, a reference page or an explanation.
2. Create an MDX file under `app/content/`. Use one level-one heading and level-two headings for the page outline.
3. Register the slug, title and section in [docs-pages.ts](app/docs-pages.ts). The sidebar groups pages by section in reading order. The slug matches the path under `app/content/` without the extension unless you specify a file. The empty slug serves [the introduction](app/content/overview.mdx) at `/docs`.
4. Open the page under `/docs/` and check its navigation and heading links.

The [shared theme](../../packages/design-system/README.md) defines the colors and controls. The app owns article typography and layout.

## Add a UI component

The docs use [shadcn](https://ui.shadcn.com/docs) with Base UI. [components.json](components.json) maps the [Neobrutalism registry](https://www.neobrutalism.dev/docs) to `@neo` and places components in [app/components/atoms](app/components/atoms). Preview a registry item from `apps/docs` before adding it.

```sh
bunx shadcn@4.24.1 view @neo/badge
bunx shadcn@4.24.1 add @neo/badge --dry-run
```

Omit `--dry-run` to add the component. Review its dependencies and map its styles to the shared theme. Preserve local changes to existing atoms when adding a component that depends on them.

- Use `Button` for actions. Use `size="icon"` with an accessible name for icon controls. The ghost variant has no frame and the outline variant has a square border.
- Use `Input` for text fields. The API search adds its own search icon and clear button.
- Use `Card` for framed content. Pass `render={<Link to="…" />}` for a linked tutorial or `render={<section />}` for a named region.

These atoms adapt the registry's [button](https://neobrutalism.dev/r/button.json), [input](https://neobrutalism.dev/r/input.json) and [card](https://neobrutalism.dev/r/card.json). The build includes the [MIT notice](public/neobrutalism-LICENSE.txt). Keep React and Base UI in this workspace. The Effect UI client shares the Tailwind tokens and component classes from `@repo/design-system`.

## Update the API reference

Run `bun run docs:api` from the root after changing SDK declarations or JSDoc. Check in the regenerated pages with the SDK changes. See [the generator guide](../../tools/api-docs/README.md) for the source and output formats.

## Add interactive examples

Use fenced code blocks for highlighted snippets and a `mermaid` fence for diagrams. Include a text description for readers who cannot see the diagram. Only pages with a diagram load the Mermaid renderer.

The [feed tutorial](app/content/tutorials/feed.mdx) imports [the request](app/examples/feed.ts) as raw text and runs the same module in the [feed panel](app/components/bluesky-feed.tsx). The browser contacts the public Bluesky AppView when you open the tutorial. The static build makes no live requests.

Use `CodeExample`, `Terminal` and `ApiLink` from [example.tsx](app/components/example.tsx) for source files, expected output and links to symbols. Use [Callout](app/components/callout.tsx) for a prerequisite that affects the next step.

## Check the site

Install Chromium once with `bun run --cwd apps/docs playwright install chromium`. From the root, run `bun run docs:check`. It regenerates the reference, compiles each TypeScript example in the introduction, tutorials and guides, builds the site, checks internal links and anchors, and runs Playwright. The tests use controlled Bluesky responses on a temporary server at port 4176.

Review the generated changes before you commit. CI fails when the checked-in reference differs from the SDK.

## Publish a build

Serve `apps/docs/dist/client` at the root of a static site. Map each directory URL to its `index.html`. Keep the filenames under `assets/` intact. The browser needs permission to connect to `https://public.api.bsky.app` for the live tutorial. The two-PDS viewer has its own image and hostname.
