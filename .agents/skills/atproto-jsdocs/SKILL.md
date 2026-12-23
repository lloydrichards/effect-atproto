---
name: atproto-jsdocs
description: Write or review public TypeScript JSDoc, module quickstarts, searchable summaries, service members and compiled examples for Effect AT Protocol packages and the generated SDK reference.
---

# Public API JSDoc

Start with the workspace README and the owning package's `package.json` exports. For the SDK, follow [the public entry point](../../../packages/atproto/src/index.ts) to each declaration. Compare the implementation, public tests and a call site. Check defaults, errors, layer requirements, resource lifetimes and protocol guarantees. Distinguish the checkout API from the version published on npm.

## Write a module overview

Put the overview before the imports in each public concept module. Leave a blank line after the closing comment so TypeScript preserves the overview in the emitted declarations even when it removes the first import. Describe the task in the first paragraph and link the main entry points. Explain what the caller supplies and what the module owns. Keep setup instructions in guides.

For each SDK reference module, follow [XrpcClient](../../../packages/atproto/src/XrpcClient.ts) for services, [Repo](../../../packages/atproto/src/Repo.ts) for operations or [Syntax](../../../packages/atproto/src/Syntax.ts) for schemas. Include a `## Quickstart` with one small example of a common task. The generator supplies the module heading and import list.

````ts
/**
 * Validate a handle locally with {@link Handle}. Use
 * {@link Identity.resolveHandle} to look up the account DID.
 *
 * ## Quickstart
 *
 * **Example** (Decode a handle supplied by a reader)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Syntax } from "effect-atproto";
 *
 * const handle = Schema.decodeUnknownSync(Syntax.Handle)("bsky.app");
 * ```
 */
````

## Write for search and editor lookup

- Give each public declaration and service member a multiline JSDoc comment. The first paragraph is the search description. Make it useful on its own. Start a function summary with an active verb. Describe the value represented by a type or constant. For overloads, explain the available forms on the first declaration.
- Explain defaults, options and caller-visible constraints where the signature leaves choices open. Document the contract behind a `Context.Service`, including fields inherited from a local interface. Explain which dependencies the layer captures and which services the operation needs at call time. State who consumes or closes a resource.
- Document a schema and its same-name decoded type separately. Describe accepted input, encoding, validation or defaults on the schema. Link back with `{@link Name}` on the type and describe the decoded value. Put cross-record guarantees on the operation that enforces them.
- For errors, identify the failing operation, the fields that distinguish causes and the caller's recovery options. Check the actual tag and whether the error is returned directly or wrapped.
- Link public declarations with `{@link getRecord}` in the same module or `{@link Repo.getRecord}` across modules. A shared schema and type name links to the schema. Qualify service members with the service name, as in `{@link XrpcClient.query}`. Use backticks for fields, external APIs and helpers outside the public reference.
- When a link inside a `Context.Service` contract points back to the class itself, TypeScript can report a recursive base type. Place the qualified link in the module overview and use backticks inside the contract.
- Keep `@internal` and `@deprecated` accurate and name the replacement for a deprecated API. Omit release and navigation tags such as `@since` and `@category`, and any `@param` tag that just repeats a type.

## Add sections where they help

Use each bold label at most once per entry, in this order. Leave blank lines between paragraphs, labels and fenced code.

- **When to use** explains a concrete choice.
- **Details** covers defaults, ordering, encoding, dependencies or lifetime.
- **Gotchas** describes a verified constraint, its consequence and a way to handle it. The site displays the following paragraph as a callout.
- **Example** shows one meaningful use. Put the task on the label line in parentheses and follow it directly with a fenced `ts` block as in the quickstart. The site uses the label as the code header.

Every example must compile independently as a TypeScript ES module. Use a function declaration for a generic helper so the example also parses in a `.mts` file. Import SDK APIs from `effect-atproto`. Use real descriptors, valid identifiers and concrete input. For a schema, show the value passed to the decoder. Accept a runtime dependency as a typed function argument when the example depends on an application service. Use controlled data for local examples. Avoid unguarded live writes and examples that require real credentials.

## Generate and verify

For the SDK, work from the repository root.

1. Check the category order and relevant existing guides in [layout.mjs](../../../tools/api-docs/layout.mjs). Navigation, signatures and source links belong to the [generator](../../../tools/api-docs/README.md). Keep the MDX and search index generated.
2. Run `bun run docs:api` for a first pass. Inspect the generated pages and index for missing summaries, misdirected links and changed symbol anchors. Check the emitted declarations for public hover text.
3. Run `bun run docs:check`. It regenerates the pages and type-checks examples from the emitted reference, including nested service examples that docgen can skip. It also checks the static site, links and browser behavior. Type checking does not run the snippets. Exercise important behavior with package tests or a controlled local example.
4. Run `bun run check` and `bun run format:check`. Commit the generated pages and index with the source JSDoc.

For other packages, verify examples against their public entry point with the owning workspace's build, examples or tests.

Adapted from the [Stack Effect JSDoc skill](https://github.com/lloydrichards/stack-effect/blob/main/.agents/skills/stack-effect-jsdocs/SKILL.md).
