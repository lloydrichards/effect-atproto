# Generate the API reference

Run `bun run docs:api` from the repository root. Commit changes under [generated](../../apps/docs/app/content/reference/generated/) with the corresponding SDK changes. Do not edit generated pages by hand.

The command builds the SDK and runs [@effect/docgen](../../packages/atproto/docgen.json). The generator checks JSDoc examples against the compiled entry point. This workspace uses TypeScript 6 for the generator and its compiler API. The rest of the project uses TypeScript 7.

[pages.mjs](pages.mjs) reads public re-exports in [index.ts](../../packages/atproto/src/index.ts) and resolves them to the original docgen sections. [services.mjs](services.mjs) adds operations from the service type and inferred layer signatures from the emitted declarations. The module list, page links and search index come from the same headings.

If the public exports change shape or docgen changes its Markdown format, check the resulting pages for missing symbols and update the conversion here.
