# @repo/atproto

Private ESM library reserved for the shared Effect-based AT Protocol implementation. It currently exports only Stack Effect's sample `greet(name)` function; no protocol operations or authentication are implemented.

## Develop

Complete the [workspace setup](../../README.md#get-started). Run from this directory:

```sh
bun run example       # build and exercise the compiled public export
bun run dev           # watch and compile src/ into dist/
bun run type-check
bun run test
bun run build
```

Consumers use the compiled `dist/index.js` entry point and need the compatible `effect` peer dependency from `package.json`. Build before importing; the root `bun run dev` watches this package.

Place future public APIs in `src/` and export them from `src/index.ts`. Keep implementation details in `src/internal/` when needed. Use `.js` extensions for relative imports in compiled library code.

Place package tests in `test/`. For source-level tests, import the public entry through `../src/index.js`. Use the package name to check the compiled entry. See the [testing skill](../../.agents/skills/atproto-testing/SKILL.md).

The package is intentionally private. Publishing, SDK selection, and app integration are deferred until the AT Protocol exploration establishes the API.

Start with [AT Protocol for frontend engineers](../../.docs/research/atproto/getting-started.md). The [research bundle](../../.docs/research/atproto/index.md) contains the protocol reference, TypeScript SDK comparisons, and candidate Effect designs.
