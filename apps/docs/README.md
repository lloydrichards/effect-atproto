# Effect × AT Protocol docs

Install Chromium once with `bun run --cwd apps/docs playwright install chromium`. The dev server and production build use it to render Mermaid diagrams. Vercel builds use the Chromium binary from `@sparticuz/chromium`.

Run `bun run docs:dev` at the workspace root and open [the local docs](http://localhost:5175/). The site runs without the demo stack.

Run `bun run docs:build` to prerender all routes. Serve `apps/docs/dist/client` from a static host with directory indexes. To check the production build locally, run `bun run docs:preview` and open [the preview](http://127.0.0.1:4175/).

## Add a page

1. Identify the reader and the decision or working result they need. Check the [existing pages](app/docs-pages.ts). If a page already covers that task, extend it. Keep advice specific to one example with that example.
2. Create an MDX file under `app/content/`. Use one level-one heading and level-two headings for the page outline.
3. Register the slug, title, description and section in [docs-pages.ts](app/docs-pages.ts). The sidebar groups pages by section in reading order. The slug matches the path under `app/content/` without the extension unless you specify a file. The empty slug serves [the introduction](app/content/overview.mdx) at `/docs`.
4. Open the page under `/docs/` and check its navigation and heading links. When merging pages, update incoming links and leave a static redirect in [public/docs](public/docs) for old bookmarks. Test the redirect with JavaScript disabled.

The [shared theme](../../packages/design-system/README.md) defines the colors and controls. The app owns article typography and layout.

## Search and link previews

Write a distinct description for each page. The build uses it for search snippets and social previews. API modules use their generated summaries. For summaries longer than 160 characters, add a shorter description to `apiPreviews` in [docs-pages.ts](app/docs-pages.ts). The article and API search keep the full summary.

The build lists the homepage and all registered pages in `sitemap.xml` and links to it from `robots.txt`. [Canonical URLs](app/site-url.ts) always use the production host. On other static hosts, match the [Vercel redirects](vercel.json) so requests for `/index.html` and `/docs/…/index.html` reach the directory URL before React Router starts.

To update the shared preview image, edit [the card layout](social-card.html) and render it from the workspace root with Chromium installed.

```sh
bun run playwright screenshot --viewport-size=1200,630 apps/docs/social-card.html apps/docs/public/social-card.png
```

Check the [PNG](public/social-card.png) at thumbnail size and commit it with the layout.

## Markdown for agents

The production build publishes `/llms.txt` as a directory of guides, examples and API modules. Append `.md` to a docs URL to read the same article as Markdown, for example `/docs.md` or `/docs/tutorials/profile.md`. The HTML links to both the directory and the article's Markdown version. Vercel points each Markdown response back to its canonical HTML page.

Use `/llms-guides.txt` for the guides and examples or `/llms-full.txt` for the complete set including API signatures. The build reads versions from the [SDK manifest](../../packages/core/package.json). To inspect the files locally, run `bun run docs:build` followed by `bun run docs:preview`.

The [Markdown exporter](app/lib/agent-docs.ts) reads the MDX tree after example expansion and before syntax highlighting. When adding an interactive component, include a text explanation of its behavior in the exporter. The build fails if it encounters an unsupported component or a diagram missing its accessible title or description. Run `bun run docs:check` to compare the exports with the prerendered code and text.

[Context7 configuration](../../context7.json) selects the public MDX and SDK guides from the repository. Once the configuration is on `main`, [add the repository to Context7](https://context7.com/add-library) using `https://github.com/lloydrichards/effect-atproto`. Check that a lookup for `effect-atproto` returns this project and that a public profile query uses the documented Effect version.

## Review a guide

Give a reviewer the rendered URL, the reader's goal and a starting state. Ask them to follow the page in a clean project before sharing implementation details. Record the first unclear step, what happened and what they expected. Retest that step after editing.

The example checker compiles TypeScript. Run the commands in the guide to check setup, output and cleanup. Before publishing, use the packed SDK. After publishing, repeat the install with `@latest`.

Choose the checks that apply to the guide.

- **Identity and records.** Try a mixed-case handle and a conflicting DID document. Only a declared `HandleNotFound` means the provider found no account. Follow a feed URI to the author's PDS. A changed CID identifies a different version but cannot tell you which came first.
- **Queries.** Follow two pages without changing the other parameters. Try a repeated cursor. Compare an invalid raw request with one the SDK rejects before sending.
- **Subscriptions.** Use the same record key on two accounts. Check a matching replay, a conflicting event, an expired cursor and an unsequenced notice. A failed save must leave the previous checkpoint usable. Restart and check for duplicate rows.
- **Signed updates.** Distinguish the record CID from the commit CID. Try a stale head and a failed save. Check that the last verified snapshot survives a restart. The two-server tutorial uses unsigned messages and cannot demonstrate this guarantee.

## Add a UI component

The docs use [shadcn](https://ui.shadcn.com/docs) with Base UI. [components.json](components.json) maps the [Neobrutalism registry](https://www.neobrutalism.dev/docs) to `@neo` and places components in [app/components/atoms](app/components/atoms). Preview a registry item from `apps/docs` before adding it.

```sh
bunx shadcn@4.24.1 view @neo/badge
bunx shadcn@4.24.1 add @neo/badge --dry-run
```

Omit `--dry-run` to add the component. Review its dependencies and map its styles to the shared theme. Preserve local changes to existing atoms when adding a component that depends on them.

- Use `Button` for actions and `buttonVariants()` on links that need the same styling. The default and `neutral` variants press into their shadow. Use `noShadow` for flat actions and `reverse` for actions that lift on hover. Keep an accessible name on icon buttons.
- Use `Input` alone or compose it with `InputGroup`, `InputGroupAddon`, `InputGroupInput` and `InputGroupButton`. The group draws a single focus outline around the field and its addons.
- Use `Card` for framed content. Pass `render={<Link to="…" />}` for a linked tutorial or `render={<section />}` for a named region. The feed uses `CardHeader`, `CardTitle`, `CardDescription` and `CardAction` to keep the refresh button next to its status.
- Use [Sidebar](https://neobrutalism.dev/r/sidebar.json) for documentation and API navigation. Below 60rem it presents the same groups in a [Sheet](https://neobrutalism.dev/r/sheet.json). `ScrollArea` keeps the current page visible between the header and footer.
- Use `Tooltip` to describe an icon action. Keep an accessible name on the button. For loading states, pair `Skeleton` with a text status.
- MDX maps table elements to the `Table` components. Introduce each table under a descriptive heading so keyboard users can identify its scrollable group. Use `Callout` for a static note with an icon, title and description. Repeated notes stay out of the page landmark list. It composes the `Alert` atoms.

The atoms adapt the Neobrutalism registry to the shared theme. `Wordmark` is local to the docs. The build includes the [MIT notice](public/neobrutalism-LICENSE.txt). Keep React and Base UI in this workspace. The Effect UI client shares the Tailwind tokens and component classes from `@repo/design-system`.

## Update the API reference

Run `bun run docs:api` from the root after changing SDK declarations or JSDoc. Check in the regenerated pages with the SDK changes. See [the generator guide](../../tools/api-docs/README.md) for the source and output formats.

The API index searches names, categories and opening descriptions. Try `Repo.endpoints` for a specific operation or `byte stream` for related entries. The index and module pages share the same category order.

During the build, [rehype-reference.ts](app/lib/rehype-reference.ts) turns generated example labels into code headers and displays gotchas in callouts. Signatures longer than 12 lines start collapsed. Expand a signature to read or copy it. Examples and shorter signatures stay visible.

## Add interactive examples

Readers start with Node.js and npm. Include the files and commands for a standalone project. Link to the repository demo only as an optional example. The optional [two-server example](app/content/tutorials/stack.mdx) uses custom XRPC operations and in-memory posts. Keep those separate from the signed repository events in the subscription tutorial.

The site targets the SDK released alongside it. Use `@effect-atproto/core@latest` with the exact Effect peer from the SDK manifest. Before publication, build the SDK, run `npm pack` in `packages/core` and substitute the tarball path for `@effect-atproto/core@latest` in a clean project outside the workspace. Test the guide there to catch imports that only work with workspace dependencies.

Use fenced code blocks for highlighted snippets and a `mermaid` fence for diagrams. Include an `accTitle` and a single-line `accDescr` in the diagram. The [MDX plugin](app/lib/rehype-mermaid.ts) generates compact and wide SVGs using the local Inter font. The page picks the layout and theme with CSS. Readers can choose **Read as text** to see the description. With JavaScript disabled, the description appears alongside the diagram. If the description is missing, the source serves as the fallback.

The [feed tutorial](app/content/tutorials/feed.mdx) uses `<CodeExample file="feed.ts" />` to show [the request](app/examples/feed.ts) that the [feed panel](app/components/bluesky-feed.tsx) runs. Vite expands this tag into a TypeScript fence before MDX highlights the code. The browser contacts the public Bluesky AppView when you open the tutorial. The static build makes no live requests.

Label each complete TypeScript program with its `.ts` or `.mts` filename, as in `ts file="query.ts"` in the [query tutorial](app/content/tutorials/serve-query.mdx). The example checker resolves imports between named files on the same page. Unnamed examples compile independently beside `app/examples/feed.ts`.

If one guide continues another project, add the same project name to each file in both guides. The [signed repository tutorial](app/content/tutorials/verify-update.mdx) uses `ts file="repo.ts" project="signed-posts"` for its shared module. Each filename must be unique within its project.

The [subscription tutorial](app/content/tutorials/subscribe.mdx) links to [replay.mjs](public/examples/replay.mjs) in the public directory so its filename matches the command readers run. It serves synthetic events on loopback using `ws` and `multiformats`. The records have real content identifiers, but the placeholder roots are unsigned. The [recovery guide](app/content/how-to/resume-consumer.mdx) uses the same script in `resume` mode. It repeats the saved event before sending newer events. Keep the original `changes` mode independent of the cursor.

Use `Terminal` and `ApiLink` from [example.tsx](app/components/example.tsx) for expected output and links to symbols. Use [Callout](app/components/callout.tsx) for a prerequisite that affects the next step.

## Check the site

From the root, run `bun run docs:check`. It regenerates the reference, compiles each TypeScript example in the introduction, tutorials, guides and API reference, builds the site, checks internal links and anchors, verifies at least 4.5:1 contrast for every emitted syntax color in both themes, and runs Playwright. The tests use controlled Bluesky responses on a temporary server at port 4176.

Review the generated changes before you commit. CI fails when the checked-in reference differs from the SDK.

## Publish a build

Serve `apps/docs/dist/client` at the root of a static site. Map each directory URL to its `index.html`. Keep the filenames under `assets/` intact. The browser needs permission to connect to `https://public.api.bsky.app` for the live tutorial. The two-PDS viewer has its own image and hostname.

### Umami analytics

For `effect-atproto.lloydrichards.dev`, set this variable in the Vercel project's Production environment and redeploy.

```sh
VITE_UMAMI_WEBSITE_ID=1a7ca7e5-41cb-4449-bb3d-08a535ac44ed
```

Vite reads the ID at build time. Leave it unset locally and in preview deployments to skip loading the Umami script.
