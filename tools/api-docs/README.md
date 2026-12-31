# Generate the API reference

Run `bun run docs:api` from the repository root. Commit changes under [generated](../../apps/docs/app/content/reference/generated/) with the corresponding SDK changes. Do not edit generated pages by hand.

The command builds the [published package](../../packages/effect-atproto/package.json) and its private workspaces, [core](../../packages/core/docgen.json), [OAuth](../../packages/oauth/docgen.json) and [Bluesky](../../packages/bsky/docgen.json), then runs `@effect/docgen` in each package. The generator checks JSDoc examples against the compiled `effect-atproto` and `effect-atproto/bsky` entry points. This workspace uses TypeScript 6 for the generator and its compiler API. The rest of the project uses TypeScript 7.

[pages.mjs](pages.mjs) reads public re-exports in the [core](../../packages/core/src/index.ts) and [Bluesky](../../packages/bsky/src/index.ts) entry points and resolves them to the original docgen sections. [services.mjs](services.mjs) adds operations from the service type and inferred layer signatures from the emitted declarations. The module list, page links and search index come from the same headings.

The standalone `effect-atproto/lexicon-generator`, `effect-atproto/oauth/browser` and `effect-atproto/oauth/node` subpaths have their own entries in [pages.mjs](pages.mjs). Keep their import lists in sync with the public modules. If the public exports change shape or docgen changes its Markdown format, check the resulting pages for missing symbols and update the conversion here.

## Write an entry

Start a public module with an overview. Use a level-two heading for a quickstart and keep examples self-contained. Put a fenced TypeScript block immediately after `**Example**` or `**Example** (Short description)`. Use `{@link getRecord}` for a symbol in this module or `{@link Repo.getRecord}` for another module. A schema and its decoded type have separate entries. A link to the shared name opens the schema.

[markdown.mjs](markdown.mjs) reads the docgen headings and categories with remark. It keeps overview sections out of search and resolves references after every page has an anchor list. [signatures.mjs](signatures.mjs) restores tagged error fields from the declaring source and uses the TypeScript checker to expand decoded schema types. The service renderer explains helper types alongside each operation without adding private modules to the public index.

Run `bun run --cwd tools/api-docs test` after generation to check the output. Run `bun run docs:check` to also compile the examples from the generated pages, check their links and test the site. The compiler checks service member examples even when docgen skips the nested JSDoc.

[layout.mjs](layout.mjs) sets the category order and related guides. Add new operations to the appropriate group. The generator rejects missing or repeated entries in explicitly ordered modules. Modules without a layout use their docgen categories. Keep navigation metadata here so it stays out of editor hovers.

Search uses the opening paragraph of each module, declaration and service member. Write the summary before any labels or examples. The index preserves link text and omits formatting, code blocks and URLs. Service members inherit the category of their class. Check existing symbol anchors when moving entries, especially when two headings have the same name.
