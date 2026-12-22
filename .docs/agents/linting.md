# Strict Effect linting

## Policy

Run `bun run check` before considering a change complete. It runs type-aware Oxlint through `effect-tsgo vp lint`, then TypeScript checks across the source workspaces. `bun run lint:fix` uses the same Effect-aware runner.

- `@effect/tsgo` 0.74.1, TypeScript 7.0.2, and Oxlint 1.93.0 match the workshop's pins. oxlint-tsgolint 7.0.2006 is a supported backend for this TS-Go release.
- Extend the `recommended`, `effectNative`, and `strict` presets; retain correctness, suspicious, and performance categories.
- Warnings fail lint, and unused disable directives are errors. Keep the existing bans on explicit `any`, non-null assertions, deep nesting, and unassigned non-CSS imports.
- The compiler plugin has `diagnostics: false`, as in the workshop. Oxlint is the single Effect diagnostic authority; `bun run type-check` alone is not the complete safety gate.
- Unstable and experimental APIs remain checked. The [shared TypeScript config](../../packages/config-typescript/base.json) lists the workspace defaults. The [AT Protocol package](../../packages/atproto/tsconfig.json) lists individual Effect exports used by its source, tests and compiled example.
- Tests may own their Layers (`strict-effect-provide` is disabled for `*.test.ts` and `*.test.tsx`). The library's build cleanup entry point may import `node:fs`; no broad tooling or test exemption is applied.
- Built output, coverage, and reference checkouts are excluded. Application source is not excluded.

`bun install` patches the native TypeScript and Oxlint integrations for editors and tools that launch stock commands. The explicit Effect wrapper also protects the lint command from relying solely on an earlier patch. VS Code settings select the native TypeScript SDK; use Effect TS-Go as the sole TypeScript language server, not alongside another TS server.

## Effect boundaries

Both lint commands run `bun run lint:policy` before the type-aware pass. Every [boundary rule](../../oxlint.policy.ts) diagnostic in apps and packages fails the check, including those in tests and helpers. The migration baseline has been removed.

Use tagged failures for expected errors. Use fibers and Deferred for coordination, Clock for time and injected clients for I/O. The browser bootstrap supplies the [browser layer](../../apps/client/src/PreviewTransport.ts) during hydration. Importing the client modules during prerendering requires no browser globals.

The [boundary plugin](../../tools/oxlint/boundaries.ts) resolves Effect imports, including aliases. Keep `Effect.try` and `Effect.tryPromise` at the adapter for a throwing or rejecting API. Map the cause to a failure the caller can handle. A rejected `Effect.promise` defects. Outer tests, entry points and callbacks invoked by foreign runtimes may start an Effect. Keep nested runners out of workflows.

Declare each adapter by exact file and list only its required methods and host names. Three contracts deserve particular care.

- The OAuth provider and store callbacks throw only the provider exceptions specified for each adapter.
- Synchronous SDK constructors reject invalid definitions with `TypeError` through [one definition helper](../../packages/atproto/src/internal/definition.ts). Invalid handler bindings and duplicate mounts are `XrpcBindingError` defects during layer construction. Malformed wire data belongs in the typed failure channel.
- The optional repository peer calls [SigningKey.sign](../../packages/atproto/src/SigningKey.ts) directly. Its type-only module preserves the native callback signature without importing the peer. Runtime Promise APIs remain restricted there.

[Policy fixtures](../../tools/oxlint/fixtures) run in the same Oxlint invocation. Register each fixture in the [check script](../../tools/oxlint/check-policy.mjs). Put expected diagnostic codes on the offending line after `// expect `. Passing lines need no marker. An unexpected diagnostic or a missing expected code fails the check. Review inferred return types, indirect aliases and failure semantics separately.

## Lint suppressions

New inline lint suppressions are forbidden in JavaScript and TypeScript. Both lint commands run `bun run lint:directives` before Oxlint. The check covers block and line comments, including the ESLint spellings that Oxlint accepts.

Fix the underlying finding. If a rule conflicts with a real boundary, document the reason in an override scoped to the specific rule and files in [the lint config](../../tools/oxlint.rules.ts). The [baseline](../../tools/oxlint/inline-directive-baseline.json) records existing directives by file and comment, with the affected line for line-scoped directives. Remove entries as the underlying issues are fixed.

## Internal exports

Use `/** @internal */` on declarations exported from a `src/internal/` directory in an app or package. The `workspace/require-internal-jsdoc` rule checks this in `bun run check`. It covers functions declared as constants, type declarations, and local bindings exported under another name. File-private helpers already have a private module boundary.

The `effect/no-unused-internal` rule fails lint when a tagged export has no production use, when a public module re-exports it, or when an explicit or inferred public signature exposes it. Test references alone do not count as production use. [Effect rule and local adaptations](../../tools/oxlint/effect/UPSTREAM.md)

## Anti-slop rules

The root config loads both vendored anti-slop plugins through the normal lint command. The [shared preset](../../tools/oxlint/anti-slop.ts) matches Stack Effect's 27 rule settings, including its Effect rules and the `typeof` allowance for type guards. [Workspace overrides](../../tools/oxlint.rules.ts) stage adoption in experiments. Both licenses and the source revision are recorded with the [vendored plugins](../../tools/oxlint/anti-slop/UPSTREAM.md). [Stack Effect's shared preset](https://github.com/lloydrichards/stack-effect/blob/8563589d0fab78dc49336c03bf0e231a8f6712f6/tools/oxlint/anti-slop.json)

The PDS applies all 27 rules to app source and integration tests.

The XRPC client and byte codec accept raw values where they validate erased inputs and outputs. The server has a scoped exception for bridging typed handlers to the runtime router. The code records the invariant behind each assertion. Four XRPC test files use literal tags to verify the values returned to callers independently of the production constructors.

The fork's native-rule suggestions overlap with existing checks for accumulating spreads, non-null assertions, explicit `any`, unsafe assertions, and preservation of caught errors. The comparison added the checks below through the existing Oxlint installation. [K-Mistele anti-slop configuration](https://github.com/K-Mistele/anti-slop#configure)

| Scope                             | Rules added                                                                                                                                                                        |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default                           | `array-callback-return`, `eqeqeq`, `no-empty`, `no-promise-executor-return`, `no-self-compare`, `no-useless-assignment`, `no-warning-comments` for `@nocommit`, and `prefer-const` |
| Type-aware default                | `no-misused-promises`, `return-await` for error-handling correctness, and `switch-exhaustiveness-check` with explicit defaults allowed                                             |
| App and package TypeScript source | `no-unsafe-argument`, `no-unsafe-assignment`, `no-unsafe-call`, `no-unsafe-member-access`, and `no-unsafe-return`                                                                  |

The existing max-depth and callback-depth checks cover nesting, and TypeScript covers switch fallthrough.

## Evaluation baseline

Compared:

- This project's initial scaffold at [`e2d1ba5`](https://github.com/lloydrichards/effect-atproto/commit/e2d1ba528cf869c70f3255f1348616a483d4a1af).
- Workshop at [`cb92574`](https://github.com/Effect-TS/effect-days-2026-workshop/tree/cb92574cd03a7605c05388e777ee29f29ee77714): `.oxlintrc.json`, `package.json`, `tsconfig.base.json`, and `pnpm-workspace.yaml`.
- A fresh Stack Effect v0.30.0 scaffold with the same client/server/library targets and `--typescript 7`.

The initial command explicitly selected `--typescript 6`. Stack Effect already defaults Bun/Node projects to TS7 and already generates the Effect strict preset for that path. Missing that preset here was a project setup choice, not a missing TS7 generator feature.

Effective configurations were inspected with `--print-config`, not inferred from rule declarations. Counts below are base configurations before file-specific overrides.

| Protection                           | Initial project (TS6) | Workshop       | Aligned project             |
| ------------------------------------ | --------------------- | -------------- | --------------------------- |
| Type-aware Oxlint                    | Not enabled           | Enabled        | Enabled                     |
| Active `effecttsgo/*` rules          | 0                     | 102            | 131                         |
| Effect strict preset                 | No                    | Yes            | Yes                         |
| Effect-native preset                 | No                    | No             | Yes                         |
| Warnings fail lint                   | Yes                   | Not configured | Yes                         |
| Explicit `any` / non-null assertions | Errors                | Disabled       | Errors                      |
| Unstable / experimental API checks   | No Oxlint rules       | Disabled       | Checked, unstable allowlist |
| Effect diagnostics                   | TS6 compiler plugin   | Oxlint         | Oxlint                      |

The aligned configuration has 104 Effect rules at error severity and 27 native-API advisories at warning severity. `denyWarnings` makes both blocking. “Strict” does not mean every available maintainer or style rule is enabled; this is the upstream strict policy plus the existing project safeguards, not a blind enable-all configuration.

## Executed qualification

Temporary fixtures were placed in `packages/atproto/src/`, linted through the root command, then removed. The initial scaffold was also installed in an isolated directory for comparison.

| Seeded mistake                            | Initial root lint | Aligned root lint                        |
| ----------------------------------------- | ----------------- | ---------------------------------------- |
| Discarded Effect inside `Effect.gen`      | Exit 0            | Exit 1: `floating-effect`                |
| Promise returned from `Effect.sync`       | Exit 0            | Exit 1: `lazy-promise-in-effect-sync`    |
| Global `Error` in the failure channel     | Exit 0            | Exit 1: `global-error-in-effect-failure` |
| Unhandled `Promise.resolve`               | Exit 0            | Exit 1: `no-floating-promises`           |
| Redundant assertion of a string parameter | Exit 0            | Exit 1: `no-unnecessary-type-assertion`  |

Also qualified after alignment:

- A native string API advisory (`"hello".toUpperCase()`) fails lint despite warning severity.
- An unused lint suppression fails lint.
- A positive `Effect.succeed(1)` export passes lint.
- Clean workspace lint, all four workspace type checks, the existing library test, and client/server/library builds pass.

The old compiler plugin did catch the discarded Effect and emitted warnings for the Promise and global Error examples. The old root `check` was therefore not devoid of Effect protection; the demonstrated gap was inactive type-aware linting and weaker severity for some Effect mistakes.

A minimal qualification fixture is:

```ts
import { Effect } from "effect";

export const floating = Effect.gen(function* () {
  Effect.succeed(1);
  return yield* Effect.succeed(2);
});

export const promiseInSync = Effect.sync(() => Promise.resolve(1));
export const untaggedError = Effect.fail(new Error("failure"));
export const unhandledPromise = () => {
  Promise.resolve(1);
};
export const redundantAssertion = (value: string) => value as string;
```

Temporarily save it as `packages/atproto/src/lint-probe.ts`, run `bun run lint`, and require a nonzero exit with each corresponding diagnostic. Remove it and require the clean command to pass. These were manual qualification probes, not new permanent CI tests.

## Stack Effect follow-up

Do **not** file “enable the Effect strict preset”: the TS7 generator already does that. Existing [issue #588](https://github.com/lloydrichards/stack-effect/issues/588) tracks broader workshop-inspired diagnostic qualification.

One narrower gap was reproduced and merits an implementation issue or a concrete follow-up on #588:

**Proposed title:** `Enable standard type-aware Oxlint checks in generated TypeScript 6 projects`.

The TS6 scaffold configures `typescript/no-floating-promises` (through correctness categories) and `typescript/no-unnecessary-type-assertion`, but omits type-aware mode and the direct oxlint-tsgolint dependency. Both example mistakes above pass `bun run lint`. In an isolated TS6 copy, installing oxlint-tsgolint 7.0.2006 and running `bun run lint --type-aware` rejected both with their expected diagnostics. Standard type-aware linting does not require switching the project to TS7.

Suggested acceptance criteria:

1. Generated TS6/Oxlint projects install a supported type-aware backend and actually run configured typed rules, or explicitly document why they cannot.
2. Positive source passes; floating Promise and redundant assertion fixtures fail with their specific diagnostics.
3. Extend the existing `apps/cli/e2e/language-service.test.ts` coverage for standalone Oxlint and Vite+; keep runtime/backend compatibility scoped to tested combinations.
4. Do not force TS7 or install the Effect TS-Go plugin in TS6 merely to enable standard TypeScript lint rules.

Other differences—one diagnostic authority, narrower API allowlists, blocking advisories—are policy choices to discuss under #588, not proven generator defects. No issue has been opened by this evaluation, and the Stack Effect checkout was not changed.
