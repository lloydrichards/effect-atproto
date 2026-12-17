---
name: atproto-jsdocs
description: Write or review public TypeScript JSDoc for Effect AT Protocol packages. Use for public module overviews, exported declarations, Effect service methods, schemas, errors, and usage examples.
---

# Public API JSDoc

Start with the workspace README and the `package.json` exports. Follow the entries to their source declarations. Compare the declaration, implementation, public tests, and a call site where available. Check defaults, error variants, Layer requirements, resource lifetime, and any AT Protocol guarantees before documenting them.

## Write for editor lookup

- Put a short JSDoc overview before the imports in each public concept module. Explain the task the module supports and name its main entry points.
- Give each public declaration a multiline JSDoc summary that stands on its own in a hover. Start a function summary with an active verb. For a type or value, describe what it represents. Document service members and options where callers need behavior the signature leaves open. For overloads, let the first declaration explain the available call forms.
- Document a same-name schema and decoded type separately. Describe accepted input, encoding, validation, or defaults on the schema. Link back with `{@link Name}` on the type and explain what the decoded value represents. Put cross-record guarantees on the operation that enforces them.
- For errors, state what failed and which fields identify the cause or support recovery. For an Effect or Layer, explain which dependencies callers provide and who owns the lifetime when the distinction affects use.
- Use `{@link Symbol}` for related declarations in scope and backticks for other identifiers. Keep `@internal` and `@deprecated` accurate. Name the replacement in the deprecation text. Leave out release, navigation, and signature-repeating tags such as `@since`, `@category`, or `@param` entries that merely repeat a type.

## Add sections when they help

Use these bold labels once each, in this order, when they add information. Leave a blank line between the summary, each section, and tags.

- **When to use** gives a concrete reason to choose the API.
- **Details** covers defaults, ordering, encoding, dependencies, or lifetime.
- **Gotchas** explains a verified constraint, what happens if it is hit, and how callers can handle it.
- **Example** shows one meaningful use in a fenced `ts` block. Use public imports and real options. Keep snippets self-contained.

For a public schema, show the input a caller passes to the decoder.

````ts
/**
 * Decodes the response body from the hello endpoint.
 *
 * **Example** (Read a response message)
 *
 * ```ts
 * import { ApiResponse } from "@repo/domain/Api";
 * import { Schema } from "effect";
 *
 * const response = Schema.decodeUnknownSync(ApiResponse)({ message: "Hello!" });
 * ```
 */
````

## Verify examples

Check examples in the owning workspace against its public API. JSDoc fences are prose to the current TypeScript check, so exercise important snippets in a temporary TypeScript file or a package example. For compiled package changes, check that the emitted declarations preserve the public documentation and run the package's build or example command. Run `bun run check` from the root.

Adapted from the [Stack Effect JSDoc skill](https://github.com/lloydrichards/stack-effect/blob/main/.agents/skills/stack-effect-jsdocs/SKILL.md).
