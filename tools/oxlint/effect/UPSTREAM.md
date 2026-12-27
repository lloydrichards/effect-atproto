# Effect Oxlint rule

The MIT-licensed `no-unused-internal.ts` is adapted from [Effect at `b16fde2`](https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/tools/oxc/src/oxlint/rules/no-unused-internal.ts). The local copy scans app and package `src/` directories and standalone sources under `examples/`, resolves workspace entry points and emitted JavaScript specifiers, and checks aliases and namespace or wildcard re-exports. In-memory declaration emit also checks inferred signatures and local types that appear in the public declarations.

`typescript-ast` supplies the TypeScript 6 compiler API used by this lint plugin. The workspace compiler remains native TypeScript 7.
