# anti-slop upstream

The original runtime plugin files come from [dmmulroy/anti-slop at `63dbb09`](https://github.com/dmmulroy/anti-slop/tree/63dbb09f73438e550a6991dc6d778f979ffbf183).
The entry points are `index.ts` and `effect/index.ts`.
The copy includes both MIT licenses and the provenance of the bundled Stylistic rule.

Stack Effect [`8563589`](https://github.com/lloydrichards/stack-effect/tree/8563589d0fab78dc49336c03bf0e231a8f6712f6/tools/oxlint) supplied this copy with its local Effect rules and ES module package metadata. This repository registers the plugins in [`oxlint.config.ts`](../../../oxlint.config.ts) and uses the same severities and options in [`../anti-slop.ts`](../anti-slop.ts).

The local Effect rules cover early-return dispatch and private unions keyed by `action`, `kind` or `$type`. Dispatch checks skip only intervening literal constants. Named exports keep their wire types. The byte-size rule checks limits such as `maxFrameBytes` and `maxBytesPerFrame` for decimal and binary unit arithmetic.

The local [Effect method resolver](effect/shared/effect-method.ts) recognizes XRPC client and server imports from the public `effect-atproto` root, the private `@effect-atproto/core` workspace, their subpaths and Bluesky’s `#core` package import.

The service-constructor import rule adds a local `protectedModules` option. Each entry pairs a repository-relative implementation module with its Layer owner. The option checks relative imports, re-exports, and string-literal dynamic imports by path. The upstream name-based heuristic still applies when the option is absent.

The local [`throw-in-effect-gen` rule](effect/rules/throw-in-effect-gen.ts) draws on the [community Effect plugin](https://github.com/mpsuesser/oxlint-plugin-effect/blob/3d2203ac73295da5a6242ec7c85c51856e87e861/src/rules/throw-in-effect-gen.ts). It resolves Effect imports and checks the nearest function body when it is passed inline, including the literal-name form of `Effect.fn`. Callbacks passed to `Effect.try` and `Effect.tryPromise` keep their own exception boundaries.

The local [`require-named-effect-fn` rule](effect/rules/require-named-effect-fn.ts) uses the same import resolution. It reports inline bodies, locally declared functions, inline `{ self }` options, and unqualified literal names supplied to `Effect.fn`. The local naming check follows immutable aliases and accepts nested owners.

The local [`no-inline-schema-type-in-exports` rule](effect/rules/no-inline-schema-type-in-exports.ts) checks `typeof X.Type` in directly exported signatures when the local value comes directly from the Effect Schema module. Same-name type aliases are the intended declaration form.

The local [tagged construction rule](effect/rules/no-manual-tagged-construction.ts) accepts literal expected values in `expect(...).toEqual`, `toStrictEqual` and `toMatchObject` in test and spec files. The rule still checks the actual value, fixtures and calls nested inside a matcher.

## Additional deterministic rules

[K-Mistele/anti-slop at 82550e3](https://github.com/K-Mistele/anti-slop/tree/82550e3682368fc31b4490c3891f6c6c8e07436c/src) supplied six generic, twelve Effect, eight Martin Fowler and six XState rules under the [same MIT license](LICENSE). The new entries in `rules/` and `effect/rules/`, the `martinfowler/` and `xstate/` plugins, `shared/{error-message,report-location}.ts`, `effect/shared/effect-modules.ts` and `modes/` use that revision. The 23 overlapping IDs retain their local implementations. Four existing local IDs remain alongside the imported rules. These include the narrower conditional spread and tagged union checks.

- `no-dev-env-branch` derives from [AI Guard](https://github.com/ai-guard-dev/eslint-plugin-ai-guard) 1.4.7 ([MIT](vendor/ai-guard/LICENSE)).
- `no-unbounded-retry` adapts the [Effect Oxlint](https://github.com/cevr/effect-oxlint) rule from `oxlint-plugin-effect` 0.32.4 (MIT).
- `stream-large-files` adapts a pattern from [Enfect](https://github.com/mpsuesser/enfect) ([MIT](vendor/enfect/LICENSE)).

The [tagged type check](effect/rules/no-manual-tagged-type.ts) recognizes a single `_tag` selector in the second argument of TypeScript's built-in `Extract` and `Exclude`. It still checks declarations, first arguments and locally shadowed utility names.

Oxlint 1.98 models object methods separately. Property lookups include both data and method properties, preserving the original visitor coverage.

The plugins use the workspace's `@oxlint/plugins` and Node's built-ins. All four entry points wrap rules with `withModes`. Generic and Effect diagnostics retain their full spans. The Git adapter compares local work to HEAD by default and accepts the CI base through `ANTI_SLOP_BASE`. It decodes Git-quoted paths and distinguishes file headers from added lines beginning with `++`. The local wrappers omit upstream lint suppressions.

Run `bunx tsc -p tools/oxlint/anti-slop/vendor/tsconfig.json` to type-check all eight plugin entry points. The retry rule recognizes Effect 4 array arguments to `Schedule.min` and `Schedule.max`. It shares [binding resolution](effect/shared/effect-method.ts) with the retry filter checks so aliases and shadowed names are handled consistently. The local `no-constant-retry-filter` rule recognizes named functions and Effect constant predicates. Both filter checks skip policies with visible mutations because retries read the predicates at execution time.

The local [trivial helper rule](effect/rules/no-trivial-helper.ts) checks simple error factories and directly called private identity functions. It preserves overloads and contextual callback types. It shares [single-return detection](effect/shared/effect-modules.ts) with the cause and retry checks. The broader JEV review stays advisory.

The local [input-sized concurrency rule](effect/rules/review-options.ts) and the vendored [literal concurrency rule](vendor/effect-oxlint/rules/no-unbounded-concurrency.ts) share the [fixed collection check](effect/shared/fixed-collection.ts). Both run in normal lint. This replaces the vendored assumption that every array or object literal has fixed size, including spreads. The [constant and mutation helpers](effect/shared/static-values.ts) come from the local retry adaptation above. The retry-filter rule uses the same helpers and remains advisory in [the inventory config](../../../oxlint.candidates.ts).

The local [telemetry rule](effect/rules/no-redacted-telemetry.ts) checks values copied from Effect Redacted into logs and spans. It complements the vendored configuration rule, which checks where secrets enter the program.

The local [resource lifetime rules](effect/rules/resource-lifetime.ts) check detached forks and unbounded buffers against Effect 4.2.0. They reuse the existing binding and mutation checks.

The local [transaction rule](effect/rules/no-network-in-transaction.ts) checks identifiable Effect HTTP and SDK client operations within SQL transactions. The SDK matcher recognizes module accessors and the Client service through root and subpath imports. The advisory JEV question also covers indirect calls and other I/O.

## JEV questions

[Rules.ts](../../jev/Rules.ts) adapts the eleven [Effect questions](https://github.com/K-Mistele/anti-slop/blob/82550e3682368fc31b4490c3891f6c6c8e07436c/src/jev/effect-rules.ts) and twelve [Martin Fowler questions](https://github.com/K-Mistele/anti-slop/blob/82550e3682368fc31b4490c3891f6c6c8e07436c/src/martinfowler/jev-rules.ts) from the same [MIT-licensed](LICENSE) revision. We retain the rule IDs, targets and probability cutoffs. Local questions distinguish session adapters and service provisioning from ordinary operations. They also clarify defect reporting, assertions on results obtained through stubs, ownership of mutable state, repeated union dispatch, unused abstractions and package boundaries. The four function prompts focus on the selected body and exclude nested implementations. The selector filters anonymous callbacks and comment-free scopes before sending requests. Effect findings use local guidance. The [opt-in runner](../../../.docs/agents/linting.md#jev-review) uses TypeScript source ranges and Effect's OpenAI DecisionModel. It runs separately from the deterministic Oxlint plugins.

## Third-party plugins

The [reference installation guide](https://github.com/K-Mistele/anti-slop/tree/82550e3682368fc31b4490c3891f6c6c8e07436c/skills/install-anti-slop) recommends 33 additional deterministic rules. We used its locked package versions and copied the selected TypeScript modules and their helpers. These ports use the workspace's Effect, Oxlint plugin API and Node built-ins.

| Local entry point                              | Package and source revision                                                                                                                              | License                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Landmines](vendor/landmines/index.ts)         | [@interfere/landmines 0.1.0 at 92084b1](https://github.com/interfere-inc/landmines/tree/92084b12872103b0f9245c0325ab571df00a574b/packages/landmines/src) | [MIT](vendor/landmines/LICENSE)                                                             |
| [AI Guard](vendor/ai-guard/index.ts)           | [eslint-plugin-ai-guard 1.4.8 at 02e3488](https://github.com/ai-guard-dev/eslint-plugin-ai-guard/tree/02e34888fe5385c1fd28480cdea4916a27a09bdd/src)      | [MIT](vendor/ai-guard/LICENSE)                                                              |
| [Effect Oxlint](vendor/effect-oxlint/index.ts) | [oxlint-plugin-effect 0.32.4 at c332613](https://github.com/cevr/effect-oxlint/tree/c3326134ce0151d845ea103aeac08c1461355939/src)                        | [MIT](vendor/effect-oxlint/LICENSE), [notices](vendor/effect-oxlint/THIRD_PARTY_NOTICES.md) |
| [Enfect](vendor/enfect/index.ts)               | [@enfect/oxlint 0.10.1 at 4e168a9](https://github.com/mpsuesser/enfect/tree/4e168a9f27a65b994cb9e5fb26178f73c200a85a/plugins/oxlint/src)                 | [MIT](vendor/enfect/LICENSE), [anti-slop notice](vendor/enfect/ANTI-SLOP-LICENSE)           |

- Landmines contributes four test rules. Its Zod-backed file-count allowances are removed. The shared ratchet controls scope and every reported line is visible.
- AI Guard contributes six rules. They use Oxlint's ESTree types, direct visitor definitions, lexical lookup and context options. The property runner exception resolves the `check` import from `./support/properties.js`, including aliases. A local function with that name is insufficient. The separate AI Guard diff CLI is outside this port.
- Effect Oxlint contributes twelve rules alongside the existing [internal-export rule](../effect/index.ts). The release declares MIT in its manifest and README without a standalone license file. We include the MIT terms with project attribution. The dynamic-import check recognizes the object form of `Effect.tryPromise` with a `try` callback.
- Enfect contributes eleven rules. Both Effect plugins use the [same source helpers](vendor/effect-oxlint/runtime/index.ts) from Effect Oxlint, including a callee matcher that accepts constructor calls. The [runner check](effect/shared/interop.ts) shares import resolution, nested runner detection and single-use operation matching with the [boundary policy](../../../oxlint.policy.ts). Test harnesses retain the separate nested-runner check. The adapter version of the shared matcher checks each throwing or asynchronous bridge by its enclosing binding and the wrapped callback or method. The [operation list](../runtime.ts) records direct calls for app, package and command entry points and the named fixture providers checked by the boundary plugin.
- The local corrected checks for unbounded retry and throwing inside Effect generators remain authoritative. All plugins use `withModes`.
- The two concurrency rules share [operator and limit detection](effect/shared/concurrency.ts), including static spreads, piped inputs and fixed collection bounds. Buffer checks share the same [unlimited values](effect/shared/limits.ts).
- Failure checks follow [constant messages and mapper returns](effect/shared/failures.ts). The cause check also covers tagged and reason handlers, including local case maps and fallback functions.
- The [redaction rule](effect/rules/no-redacted-telemetry.ts) checks failures, XRPC errors and HTTP response bodies alongside telemetry. It uses the same mapper resolution as the boundary policy.
