# Strict Effect linting

## Policy

Run `bun run check` before considering a change complete. It runs the adapter fixtures, type-aware Oxlint through `effect-tsgo vp lint`, a strict pass over all permitted operations and TypeScript checks across the source workspaces. `bun run lint:fix` uses the same Effect-aware runner.

- Use `@effect/tsgo` 0.79.0 with TypeScript 7.1.2, Oxlint 1.98.0 and oxlint-tsgolint 7.1.2000. Vite+ 1.11.1 bundles the same Oxlint version. Keep `typescript-ast` on TypeScript 6 for the compiler API used by the lint tools.
- Extend the `recommended`, `effectNative`, and `strict` presets; retain correctness, suspicious, and performance categories.
- Warnings fail lint, and unused disable directives are errors. Keep the existing bans on explicit `any`, non-null assertions, deep nesting, and unassigned non-CSS imports.
- The compiler plugin has `diagnostics: false`, as in the workshop. Oxlint is the single Effect diagnostic authority; `bun run type-check` alone is not the complete safety gate.
- Unstable and experimental APIs remain checked. The [shared TypeScript config](../../packages/config-typescript/base.json) lists the workspace defaults. The [AT Protocol package](../../packages/core/tsconfig.json) lists individual Effect exports used by its source, tests and compiled example.
- Install test layers at the runner. Keep `strict-effect-provide` enabled throughout the workspace. When a test needs to reopen a database or flush an exporter before an assertion, bind the specific layer to a named fixture. The [operation list](../../tools/oxlint/runtime.ts) records its name, input and reason. Avoid generic helpers that accept arbitrary layers.
- Built output, coverage, and reference checkouts are excluded. Application source is not excluded.

`bun install` patches the native TypeScript and Oxlint integrations for editors and tools that launch stock commands. The explicit Effect wrapper also protects the lint command from relying solely on an earlier patch. VS Code settings select the native TypeScript SDK; use Effect TS-Go as the sole TypeScript language server, not alongside another TS server.

`bun run lint:integrity` checks typed parameters of named Effect operations in apps, packages and examples. Yield the service or use its accessors. Provide the chosen instance at the layer, command or request boundary. The check has no autofix because moving a lookup across a local override can select a different account or transport.

## JEV review

The `prefer-effect-module` advisory checks byte limits, repeated discriminator branches, validation of unknown inputs and filesystem path construction. Preserve wire formats, units and error behavior when applying a suggestion.

`bun run lint:jev` previews a semantic review of tracked TypeScript changes against `HEAD`, including staged and unstaged edits. It prints the selected paths, request count and question count. The preview runs locally without a key. The edit hook and `bun run check` run only the JEV type check and offline tests.

```sh
bun run lint:jev --base origin/main
bun run lint:jev --file apps/appview/src/Store.ts --file apps/appview/src/AppView.ts
bun run lint:jev --calibrate
bun run lint:jev --benchmark 1
bun run lint:jev --file packages/core/src/XrpcClient.ts --rule anti-slop-effect-jev/error-as-value
```

Use `--base` to compare the working tree with the merge base of that ref and `HEAD`. Repeat `--file` to inspect up to ten distinct whole files, including non-ignored untracked files. Duplicate paths are reviewed once. Both modes cover TypeScript under `apps/`, `examples/`, `packages/`, `infra/` and `test/`. File rules see the entire file. Function rules target functions that overlap changed lines, or all functions with `--file`. Tests get only the `test-cannot-fail` question. See [the rules](../../tools/jev/Rules.ts) for their prompts and probability thresholds.

**Adding `--send` makes paid requests.** Check the preview and contents first. Each request sends the repository-relative path, **complete numbered source including comments**, and applicable questions to the [OpenAI Decisions API](https://developers.openai.com/api/docs/guides/decisions), even for a one-line change. Keep secrets out of reviewed files. Load `OPENAI_API_KEY` into the local environment through your secret manager, then repeat the preview command with `--send`. Never commit the key.

The runner uses Effect's `DecisionModel` with `gpt-6-luna`. It limits a manual run to ten files, two concurrent requests and 60 seconds per request. It rejects files over 64,000 characters or 400 questions before sending anything. For working-tree reviews, use `--file` or `--rule` to narrow the selection. Manual runs make fresh requests.

The selector asks naming questions for named functions and bound Effect operations. Untyped anonymous callbacks skip the primitive-value question. Comment checks exclude functions that have no comments outside their nested functions. Ask about each function’s own body to avoid repeating a finding on its enclosing factory.

Inspect each finding before changing code. The report includes the file or function range, rule ID, probability and suggested action. Findings from `prefer-effect-module`, `service-argument`, `repeated-layer-build` and the Martin Fowler rules are advisory. Other Effect findings fail the live command. `DecisionModel.decideSettled` keeps valid answers when an individual question is refused, missing or invalid. The runner finishes other files even if a request fails. Any incomplete review exits nonzero.

Use `--send --json` to capture the full score table, unanswered reasons, failures and token usage on stdout. Check `incomplete`, `failures` and `unpriced` before comparing runs. Estimates use December 2026 [standard rates](https://developers.openai.com/api/docs/pricing), including cache reads and writes, before regional premiums or account adjustments. The total excludes requests with missing or inconsistent pricing data.

When reviewing a retry, check the attempt or elapsed-time bound separately from which failures are eligible. For UI commands, follow a failure event through the update and view. Displaying the reason to the user is explicit handling. Returning a success notice after a failed write is a silent failure.

Use `bun run lint:jev --calibrate --send` for ten paid synthetic requests. The [five pairs](../../tools/jev/Calibration.ts) exercise six rules in twelve decisions, each with a violation and a legitimate counterexample. The runner sends example code, synthetic paths and questions. Expected labels stay local. Calibration fails on any mismatch or incomplete result. Run it separately from repository reviews and compare the same paths and thresholds when tuning rules.

Use `bun run lint:jev --benchmark 1` to preview up to five pairs from the [regression set](../../tools/jev/benchmark.json). Batch 7 covers service arguments and repeated layer builds. Batch 8 covers manual input validation. Add `--send --json` for one paid request per example. The CLI sends the synthetic path, source and all applicable questions. Labels and change descriptions remain local.

The JSON `metrics` object scores the labeled rule only. A missing, refused or ambiguous target counts as unanswered. Sum the batches’ TP, TN, FP and FN counts before calculating rates over answered targets. Report unanswered targets and incomplete files separately. Other alerts stay in the raw report. A mismatch or any incomplete review exits nonzero. These examples guide prompt changes. Evaluate new full-file pairs separately before changing enforcement.

### Advisory PR reviews

See the [SDK backtest](jev-backtest.md) for measured coverage, cost and calibration results.

The [JEV workflow](../../.github/workflows/jev.yml) starts alongside [CI](../../.github/workflows/ci.yml) when a same-repository PR opens, reopens or receives a push, including on drafts. It listens for GitHub's [`workflow_run` requested event](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run). Rerunning CI does not start another paid review. Findings and incomplete automatic reviews stay advisory. The normal CI check stays offline for JEV.

JEV skips pushes to the default branch, forks, Dependabot and runs without a single associated PR. If GitHub skips PR CI, for example because of a merge conflict, use [manual review](#manual-review). Changes to the trigger take effect once they reach the default branch.

**Each eligible update can incur OpenAI charges.** JEV compares the full PR with its immediate base. Automatic runs reuse complete scores from the last available PR cache when the Git blob, path, model and ordered prompts match. The cache key includes the trusted reviewer code and lockfile. Only scores and matching metadata are cached. Source text and credentials stay out of the cache. Cached answers contribute to coverage and findings, with zero new tokens or cost. A cache miss, partial answer or changed scope triggers a fresh request. Each request includes the complete file, comments and path. Keep secrets out of source. Configure `OPENAI_API_KEY` as a repository Actions secret. Disable the workflow in Actions to pause paid reviews.

Automatic and manual runs queue together per PR. Automatic runs skip superseded heads and use the current base when they start. Manual runs require both previewed revisions to match.

GitHub runs the workflow and installs dependencies from the default branch. JEV reads the PR's Git blobs as data. It previews the selection without the key, checks that the PR is still open at both revisions and verifies the exact manifest before sending. Automatic reviews use `--automatic --approved @path/to/manifest.json` to read the complete approved manifest without a command-line size limit. They run up to six sequential batches of ten files with two concurrent requests. After each batch the runner stops if usage is missing or estimated charges have reached $0.25. This is a stop threshold, so the last batch can exceed it. Deferred files make the report incomplete. Per-file limits still apply before sending. An empty selection costs nothing and only updates a comment if one already exists.

Look for **JEV advisory** on the PR head in Checks. A complete review with no findings is green. Findings, incomplete coverage and empty selections are neutral. The workflow run itself can succeed in all of these cases. Check the number of completed files and deferred requests before interpreting a zero. The check names the PR and shows the reviewed base. Retargeting the PR marks the previous coverage as outdated. A force-push to its base branch also marks coverage outdated when the merge base changes or cannot be verified. Twice an hour, a workflow on the default branch checks open PRs for missed base changes, including force-pushes to older commits without the trigger. It marks a previous review outdated only if the merge base changed or cannot be verified. If a retarget event was missed and the merge base is unchanged, the original check and summary remain. GitHub can delay scheduled runs. Reviews and coverage updates share a queue per PR. These metadata checks make no model requests. Push a change or dispatch a manual review for the new base. Keep this advisory check out of branch protection requirements.

JEV updates one summary comment with up to 40 findings and links to the run. It posts up to ten inline suggestions as a non-blocking comment review. Function suggestions use an added line in the selected scope, excluding nested function bodies. File-wide observations use the first edit as an anchor. Only additions visible in GitHub’s patch qualify. Existing matching bot comments on the same line are skipped before applying the limit. If GitHub rejects the inline review, the summary remains available. Each completed report also writes a `JEV usage` JSON line in the publication step. Sum `estimatedUsd` across runs, including reruns, and report `unpriced` separately. If the PR changes during review, the result stays in the run summary. To assess precision, compare each finding with the cited revision and record confirmed and false positives by rule. Track missed issues from human review separately. Model probabilities alone do not measure accuracy.

#### Manual review

A maintainer can still dispatch from the default branch. Preview an open, same-repository PR using its immediate base and full head SHA. Fetch both commits first.

```sh
pr=123
base=$(gh pr view "$pr" --json baseRefOid --jq .baseRefOid)
head=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
manifest=$(bun run lint:jev --base "$base" --head "$head" --json)
printf '%s\n' "$manifest"
```

With `--head`, JEV reads regular Git blobs from that commit and ignores local edits. Inspect every selected file at the approved revision. **Dispatch approves paid requests for complete files, including paths and comments.** The workflow reviews the unfiltered PR. If more than ten files qualify, split the PR and preview the new revision. Use the exact base, head and JSON manifest from the preview. Before the first request, JEV compares every selected path, blob ID and question count with the approved list. For a local committed review, pass the same manifest with `--send --approved "$manifest"`.

```sh
gh workflow run jev.yml --ref main -f pr="$pr" -f base="$base" -f head="$head" -f manifest="$manifest"
```

If the head or base changes during the run, check the workflow summary and preview the new revision before approving another run. Each dispatch and each rerun can incur charges, even if only comment publication failed.

## Codex edit checks

Run `bun install --frozen-lockfile` and `npm ci --prefix test/reference-pds --ignore-scripts` before trusting the [project hooks](../../.codex/hooks.json) in `/hooks`. The reference PDS probes need their own dependencies for type-aware linting. The [edit hook](../../tools/codex/check-edit.mjs) runs `bun run check` at the repository root after each patch. For shell commands it compares the paths, sizes and modification times of tracked and non-ignored untracked files before and after the command. This skips read-only commands and ignored build output. A tool that preserves both size and modification time can escape detection.

The check runs synchronously. A failure adds diagnostics to the tool result and leaves the edit on disk. If the hook is disabled or times out, run `bun run check` manually.

## Inspect the full enforcement list

Run `bun run lint:enforcement` from the root after installing the [reference PDS dependencies](../../test/reference-pds/README.md). Both `bun run lint` and `bun run lint:fix` run this pass, so CI also checks permissions during `bun run check`. The command writes `.cache/reports/oxlint-enforcement.json` from the installed linter and the workspace configuration.

| Report section                                                | What to inspect                                                                                                      |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `main.native`                                                 | Effective presets and categories. Oxlint prints core ESLint names without a prefix. Both `deny` and `warn` block CI. |
| `main.configured`, `main.options`                             | Local rule options, type-aware checking, unused directives and warning policy.                                       |
| `main.plugins`, `main.coverage`, `main.areas`                 | JavaScript rules omitted by `--print-config`, including the scope of every ratcheted rule.                           |
| `main.checks`                                                 | Additional internal-export and unsafe-type rules by path.                                                            |
| `main.operations`, `boundary.operations`                      | Individual runtime calls. The boundary pass checks the app and package subset again.                                 |
| `boundary.providers`                                          | Named test providers and their exact layer expressions.                                                              |
| `main.exemptions`, `main.nativeOperations`, `main.inline`     | Native overrides, allowed operations with source locations, and the two exact line directives.                       |
| `boundary.rules`, `boundary.adapters`, `boundary.permissions` | Default restrictions and each allowed bridge, host operation, type or thrown exception.                              |
| `main.ignores`, `boundary.ignores`, `boundary.targets`        | Files outside each pass. Plugin sources and deliberately invalid fixtures have separate checks.                      |

### How native permissions work

Some native rules accept only a file-level setting. The [workspace preset](../../tools/oxlint.rules.ts) derives those settings from [specific permissions](../../tools/oxlint/permissions.ts). The [strict pass](../../tools/oxlint/enforcement.mjs) withdraws every setting, locates each native diagnostic in the TypeScript syntax tree and matches one permission by file, rule and operation. It checks imported bindings, host methods, callback names, loop operations and type assertions. Names and expressions are part of the policy. Moving a call to another line is safe. Renaming a fixture or changing a permitted expression can require a policy edit.

A standalone editor or `vp lint` run sees only the first pass. Use `bun run lint` to catch an additional call inside those files. Likewise, raw `oxlint.policy.ts` reports all restricted globals and Promise types. `bun run lint:policy` verifies those diagnostics against the named host operations and rejects the rest. Neither pass traces the implementation of a named callback.

### Review an exception

1. Run the ordinary checks first. Inspect the reported lines and try a typed API, a narrower rule option or a discoverable TypeScript project. For example, the [client tests](../../apps/client/test/tsconfig.json) need Bun types, and the [sync probe](../../test/reference-pds/tsconfig.json) uses `rootDirs` to resolve SDK types from source before a build. At runtime Node loads the compiled SDK.
2. For a genuine conflict, give the exact file, rule and contract in [the native permissions](../../tools/oxlint/permissions.ts), [runtime operations](../../tools/oxlint/runtime.ts) or [the adapter policy](../../oxlint.policy.ts). Explain what would break, including any independent check. Prefer an option such as permitting the Effect discriminator `_tag` over disabling a rule.
3. Rerun `bun run lint:enforcement`. It withdraws file exceptions and operation permissions while preserving positive checks, then measures the adapter pass with every permission withdrawn. Missing reasons, unused permissions and repeated uses of a single operation fail the audit. Deliberate policy fixtures have their own expected diagnostics in `lint:policy`.
4. Inspect each operation and its caller. Add a failing fixture for new matchers. An unused, changed or duplicate operation should fail even if the overall count stays the same.

### When an exception is still needed

Compare the report before and after a change by file, rule and permission. A lower count can hide a new exception on a different file. Compare the affected operations too. For a bridge, inspect the arguments and error mapping as well as the foreign method.

- For a runtime call, identify who invokes the callback and who owns cleanup. Prefer the platform runner for a Bun command. Property helpers return effects so the test supplies its layer once. Synchronous schema checks can use `Schema.decodeResult` or `Schema.encodeResult`.
- For a host API, name the required behavior. Examples include forwarding an HTTP body, supplying Fetch with preconnect to the OAuth issuer and reading the clock in Chromium. Keep browser access in the hydration layer and loopback test servers in the scoped fixture.
- For a type mismatch, identify the exact external contract and the test that exercises it. The optional repository peer must remain absent from client-only bundles. The mixed replay and packed consumer checks exercise the dynamic import paths. Revisit the record assertion when the peer's LexMap type accepts signed 64-bit integers.
- For a test scope, check whether moving the layer changes when resources open, flush or close. A layer needed only by a test should normally be the final provision before the runner. A narrower lifetime can be essential for restart, cancellation and telemetry tests.

The SDK checks the [Bun generator commands](../../packages/core/scripts/tsconfig.json) separately with the shared platform configuration. This keeps Bun types out of the public SDK project. The package verification command runs the fixture generator from the temporary consumer's directory.

## Effect boundaries

Both lint commands run `bun run lint:policy` before the type-aware pass. The [boundary rules](../../oxlint.policy.ts) cover apps and packages including their tests and helpers, the Alchemy entry point, infrastructure, interop fixtures and JEV. The policy check and the unmasked enforcement report use the same target list. The standalone Node probes under `test/reference-pds` use the reference SDK and have a separate dependency tree. Each approved bridge must use the direct object form of `Effect.try` or `Effect.tryPromise` with a known callback or callee and its own error mapper. Extracting the bridge itself or importing a runner under an alias cannot consume a direct-call permission.

Use tagged failures for expected errors. Use a Latch for a readiness or release signal, Deferred to carry a result, Clock for time and injected clients for I/O. The browser bootstrap supplies the [browser layer](../../apps/client/src/PreviewTransport.ts) during hydration. Importing the client modules during prerendering requires no browser globals.

Use typed failures even for constant messages and lazy mappers. Returning `error.message` from `Effect.mapError` loses the failure type. A `catchTag`, `catchTags`, `catchReason` or `catchReasons` handler replacing a failure should preserve its cause or record the failure before narrowing. For reason handlers, keep the reason or the outer error. When using `tapErrorTag`, cover every tag the handler replaces. An empty tap records nothing. Return a safe public error at the protocol boundary.

The [boundary plugin](../../tools/oxlint/boundaries.ts) resolves Effect imports, including aliases. Keep `Effect.try` and `Effect.tryPromise` at the adapter for a throwing or rejecting API. Map the cause to a failure the caller can handle. A rejected `Effect.promise` defects. Outer tests, entry points and callbacks invoked by foreign runtimes may start an Effect. Keep nested runners out of workflows.

Declare each adapter by exact file, enclosing binding and operation. Review changes to the callback body separately. Three contracts deserve particular care.

- The OAuth provider and store callbacks throw only the provider exceptions specified for each adapter.
- Synchronous SDK constructors reject invalid definitions with `TypeError` through [one definition helper](../../packages/core/src/internal/definition.ts). Invalid handler bindings and duplicate mounts are `XrpcBindingError` defects during layer construction. Malformed wire data belongs in the typed failure channel.
- The optional repository peer calls [SigningKey.sign](../../packages/core/src/SigningKey.ts) directly. Its type-only module preserves the native callback signature without importing the peer. Runtime Promise APIs remain restricted there.

[Policy fixtures](../../tools/oxlint/fixtures) run in the same Oxlint invocation. Register each fixture in the [check script](../../tools/oxlint/check-policy.mjs). Put expected diagnostic codes on the offending line after `// expect `. Passing lines need no marker. An unexpected diagnostic or a missing expected code fails the check. Review inferred return types, indirect aliases and failure semantics separately.

## Policy integrity

`bun run lint:integrity` compares the working tree with the merge base of `HEAD` and `ANTI_SLOP_BASE` (default `HEAD`). Run `ANTI_SLOP_BASE=origin/main bun run lint:integrity` to include committed changes. CI supplies the immediate PR base, including for stacked branches. Both lint commands run this check. CI also invokes the comparator directly so changing a package script cannot skip it.

The [comparison](../../tools/oxlint/integrity.mjs) parses the earlier files without running them. It checks literal rule settings, presets, plugins, ratchet coverage, ignores, operation permissions, the inline suppression baseline, root and workspace check commands, TypeScript project inputs and strictness. Removing permissions and adding errors are allowed. A change to an existing rule's options requires review even if it tightens the rule. Keep the original protection or update the comparison with a test that distinguishes the stronger setting.

This checks declarations in the [listed files](../../tools/oxlint/check-integrity.mjs). Computed settings, plugin implementation changes and edits to CI itself still need review. The enforcement pass separately checks actual diagnostics against permitted operations.

## Lint suppressions

New inline lint suppressions are forbidden in JavaScript and TypeScript. Both lint commands run `bun run lint:directives` before Oxlint. The check covers block and line comments, including the ESLint spellings that Oxlint accepts.

Fix the underlying finding. If a rule conflicts with a real boundary, document the reason in an override scoped to the specific rule and files in [the lint config](../../tools/oxlint.rules.ts). The [baseline](../../tools/oxlint/inline-directive-baseline.json) records existing directives by file and comment, with the affected line for line-scoped directives. Remove entries as the underlying issues are fixed.

## Internal exports

Use `/** @internal */` on declarations exported from a `src/internal/` directory in an app or package. The `workspace/require-internal-jsdoc` rule checks this in `bun run check`. It covers functions declared as constants, type declarations, and local bindings exported under another name. File-private helpers already have a private module boundary.

The `effect/no-unused-internal` rule fails lint when a tagged export has no production use, when a public module re-exports it, or when an explicit or inferred public signature exposes it. The analyzer scans `apps/*/src`, `packages/*/src` and `examples/`, including examples with no `src` directory. Test references alone do not count as production use. [Effect rule and local adaptations](../../tools/oxlint/effect/UPSTREAM.md)

## Anti-slop rules

Use the [maintenance skill](../../.agents/skills/maintain-anti-slop/SKILL.md) for plugin changes and the [ratchet skill](../../.agents/skills/ratchet-anti-slop-rule/SKILL.md) for rule audits and incremental enforcement.

The [shared preset](../../tools/oxlint/anti-slop.ts) retains the original 27 settings from [Stack Effect](https://github.com/lloydrichards/stack-effect/blob/8563589d0fab78dc49336c03bf0e231a8f6712f6/tools/oxlint/anti-slop.json). The [ratchet](../../tools/oxlint/ratchet.ts) adds local and vendored checks alongside the Effect TS-Go checks below. The [source guide](../../tools/oxlint/anti-slop/vendor/README.md) links examples for writing and testing a rule. See [provenance](../../tools/oxlint/anti-slop/UPSTREAM.md) for versions and local adaptations. No model or third-party review service runs during lint.

### Coding taste

Use `Effect.fn("Owner.operation")` for traced work. The naming rule checks literal names, local constants and fields of local object literals. It follows immutable module aliases and simple destructured constructors. Nested owners such as `Tid.Generator.next` are valid. Review computed names and imported constants at their definitions.

Document each public declaration in the SDK and domain packages. For a schema that defines a model, export a same-name type with `export type Name = typeof Name.Type` and link to the schema with `{@link Name}` in the type's JSDoc. `lint:integrity` follows TypeScript exports from the SDK entry point and the domain subpaths. A same-name interface can describe a native value or extend the exact decoded type without adding members, as in `Identity.DidDocument`. Link the interface to its schema too. For overloads, document the first signature. Type-only re-exports expose the type without its runtime schema. A `Schema.decodeTo` codec that converts between representations does not need a second name for its output. Review the accuracy of the documentation and examples separately.

Give top-level `Context.Service` and `Context.Reference` classes and values a unique nonempty literal key. They share one runtime namespace. `lint:integrity` checks for collisions across source and test files and compares each binding with its key at the merge base. Keep the key unchanged when moving or renaming a class, since the comparison matches by path and binding name. Review indirect factories and nested declarations separately.

Keep credentials wrapped in typed failures. The same rule checks local tagged errors, Effect failure values, `XrpcServer.error` and HTTP response bodies. Request authentication, presence checks and response cookie options remain separate from public response bodies.

Keep `Redacted.value` out of Effect logs and spans. `no-redacted-telemetry` follows local constants, interpolated strings, arrays and local object fields. It checks direct attribute and event writes on spans from `Effect.useSpan`, `Effect.currentSpan` and Effect span constructors. Pass the redacted value to a logger or report a safe status. Review indirect flows through helpers separately.

Use `Effect.forkScoped`, `forkIn` or `forkChild` to tie a worker to its owner. `no-detached-fiber` covers direct calls and bare callback or pipe steps. `no-unbounded-buffer` rejects unbounded queues and PubSubs, including `Queue.make()` without a capacity, and explicitly unbounded stream, channel and replay buffers. Set a finite `bufferSize` for `Stream.callback`, `Channel.callback`, `Channel.callbackArray` and `Stream.fromEventListener`. Review dynamic capacities and overflow strategies at the call site.

Keep HTTP and XRPC operations outside `sql.withTransaction`. This includes `XrpcClient.query` and calls on a client acquired with `yield* XrpcClient.Client`, including subpath imports. The `no-network-in-transaction` rule follows direct calls, pipe steps and `Effect.fn` decorators on recognized SQL clients. It checks inline work, local Effect values and recovery handlers. Returning a request as a value with `Effect.as` does not execute it. Only `afterCommit` on the same SQL client defers a request past the write. Review helper implementations and indirect network access separately.

### Additional Effect TS-Go checks

The ratchet exercises each additional native rule with a rejected example and a passing alternative under the installed Effect version. These checks cover do notation, loops accumulating yielded values, nested generators, schema type access, merged layers passed to `Effect.provide` and service class declarations.

The SQL rule rejects explicit row type arguments on tagged queries. Decode driver results before reading fields with `Schema.decodeUnknownEffect` or use `SqlSchema` for encoded requests and decoded results. The rule catches a type assertion, but cannot prove every untyped query validates its rows. Keep missing records distinct from invalid data.

Three candidates had no findings but also no applicable failing example. In [TS-Go 0.74.1](https://github.com/Effect-TS/tsgo/tree/%40effect%2Ftsgo%400.74.1/docs/rules), `missing-effect-service-dependency` and `schema-union-of-literals` target Effect 3. The workspace uses Effect 4. `prefer-namespace-import` requires configured namespace packages. This workspace uses barrel imports from `effect`. Revisit these checks when those contracts change.

The audit also tracks `type-union-to-schema-union`. A type-only export supports `typeof A.Type | typeof B.Type` but exposes no values to pass to `Schema.Union([A, B])`. Keep this diagnostic advisory while it flags those imports.

### Third-party sources

The plugins run from TypeScript in `tools/oxlint/anti-slop/vendor`. The [source revisions and licenses](../../tools/oxlint/anti-slop/UPSTREAM.md#third-party-plugins) identify the upstream releases and local changes. Only the selected rules and their helpers are included.

| Plugin                                                                      | Rules | Coverage                                                                                                                          |
| --------------------------------------------------------------------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------- |
| [Effect Oxlint](../../tools/oxlint/anti-slop/vendor/effect-oxlint/index.ts) |    12 | Resource acquisition, runtime and layer lifetime, streams, concurrency, logging, child processes, imports and suppression reasons |
| [Enfect](../../tools/oxlint/anti-slop/vendor/enfect/index.ts)               |    11 | Effect execution, errors, secrets, Option, mutable state, iteration, durations and assertions                                     |
| [AI Guard](../../tools/oxlint/anti-slop/vendor/ai-guard/index.ts)           |     6 | Placeholders, test shortcuts, assertion quality, undeclared imports and silent fallbacks                                          |
| [Landmines](../../tools/oxlint/anti-slop/vendor/landmines/index.ts)         |     4 | MSW, fixed sleeps, polling recorder state, retries and timeouts                                                                   |

Enfect and `boundary/interop` share a [runner check](../../tools/oxlint/anti-slop/effect/shared/interop.ts). Outside test harnesses, each [approved operation](../../tools/oxlint/runtime.ts) matches one direct call by file, runner method and argument expressions. Name longer programs before running them. A second call, a different argument or passing the runner to `pipe` needs a separate review. Test harnesses can run effects at their outer boundary. App and package tests reject nested runners.

Effect TS-Go checks inline layer provision. It cannot see where a partially applied `Effect.provide(layer)` will run. The additional `boundary/fixture-provider` check restricts those bindings to one use of the named fixture definition in its file. A fixture may be applied to multiple tests. Inspect the lifetime and contents of the named layer or program during review because the check does not trace its implementation.

### Subscription lifetime

The `main.subscriptionRetry` entry documents one intentional exception to the retry limit. Relay and AppView run [followSubscription](../../infra/Subscription.ts) for the lifetime of each subscription. A transient outage logs a warning after 240 failed connections and starts another batch. A clean end, a terminal error or closing the scope stops the worker. The exception documents this outer loop. The ordinary retry rule still checks every batch.

### Ratcheting rules

`bun run check` runs `lint:rules` to type-check all eight plugin entry points and check passing and failing examples for each added rule, then runs the normal lint pass. All 65 rules currently use `"all"` and check whole files everywhere they apply. During a rollout, a new rule can check whole files in the listed areas and changed lines elsewhere. Each plugin keeps its own scope, such as skipping tests for function length.

Run the following commands from the workspace root.

```sh
bun run lint:audit
bun run lint:audit --json
bun run lint:ratchet --rule anti-slop/no-instanceof --area relay
# Replace 81 with the PR number for this checkout.
base=$(gh pr view 81 --json baseRefOid --jq .baseRefOid) &&
  test -n "$base" && ANTI_SLOP_BASE="$base" bun run lint
```

The audit forces full-file mode for every ratcheted rule and both [audit candidates](../../oxlint.candidates.ts). The JSON report includes zeros by area and the location of each finding. The text summary lists affected areas. `lint:ratchet` adds locations and messages. Both report existing findings without failing on their count. Missing files, unclassified paths, invalid filters and malformed results need investigation. The separate [Effect boundary policy](#effect-boundaries) has its own targets.

The concurrency rules inspect direct calls, curried calls and the first step of `pipe` or `.pipe`. Effect traversals, dynamic replication and concurrent Stream operators reject `"unbounded"` and `Infinity`. For streams created with `fromIterable` or `fromArray`, any visible growth can invalidate the original size bound, even after pipeline construction. Local option spreads respect the last known write. When a later spread could change the limit, review it manually.

Normal lint rejects unbounded traversal with `effect/noUnboundedConcurrency` and input-sized limits such as `Effect.forEach(items, run, { concurrency: items.length })` or `Effect.all(items.map(run), { concurrency: items.length })` with `anti-slop-effect/no-input-sized-concurrency`. Use a fixed cap or omit concurrency for sequential work. Both rules recognize fixed arrays without spreads, static non-iterable records passed to `Effect.all`, directly annotated tuples without rest elements and `slice(0, n)` with a nonnegative integer literal or constant. A write through a binding or its aliases can invalidate the size bound. Mapping copies the bound at the time of the call. Removing elements with `shift`, `pop`, deletion-only `splice` or a length reset to zero preserves it.

The inventory also runs `anti-slop-effect/review-retry-filter`. This advisory check identifies positive retry counts without an effective error selector, including `Schedule.recurs(n)`, policies with standard backoff schedules and literal arrows that always continue. Check whether the upstream error channel already contains only transient failures. A `while` or `until` predicate can filter failures. The existing `no-unbounded-retry` rule checks termination separately. Inspect the inventory with `bun run lint:ratchet --rule anti-slop-effect/review-retry-filter`.

The two local rules resolve Effect import aliases and skip shadowed bindings. They inspect direct calls with inline or constant options. Computed option keys, spreads and unknown schedule implementations require manual review.

For a rule still checking changed lines, set `ANTI_SLOP_BASE` to the immediate parent branch or SHA of the PR being reviewed. With no explicit base the local check covers staged, unstaged and new files against HEAD. CI checks the PR base SHA or the previous tip on pushes. One lint worker avoids concurrent Git processes exhausting memory. When Git cannot compute a diff, the plugin warns and checks every line.

Fix one cause at a time. At zero, add the area to the rule in [ratchet.ts](../../tools/oxlint/ratchet.ts). Once all areas pass, set the rule to `"all"`. Recheck the counts, run the relevant tests and run `bun run check`. Keep the full-file checks in clean areas as you work through the remaining findings.

### Scope of the native checks

The [upstream recommendations](https://github.com/K-Mistele/anti-slop#configure) overlap with the workspace checks for non-null assertions, explicit `any`, unsafe assertions and preservation of caught errors. The five type-aware unsafe argument, assignment, call, member access and return checks cover `.ts`, `.tsx`, `.cts` and `.mts` in app, package and example sources. The standalone `check.mts` consumer imports generated modules that exist only during `pack:check`. JavaScript tooling still receives the main rules. The additional five checks need TypeScript project information to resolve their inputs.

TypeScript checks `noImplicitReturns` and switch fallthrough. Oxlint's return check can miss exhaustive switches and flag generators that return a yielded failure but have no success value. Keep `return yield*` on paths that cannot succeed. Effect TS-Go checks those exits. Return the final operation where it already produces the intended result. For a mixed generator that only needs to signal success, return `undefined` explicitly. XRPC models an absent response body with a `void` generic default. The client tests check the bodyless result and use it in union assertions.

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

At the time of this comparison the aligned configuration had 104 Effect rules at error severity and 27 native-API advisories at warning severity. `denyWarnings` makes both blocking. “Strict” does not mean every available maintainer or style rule is enabled; this is the upstream strict policy plus the existing project safeguards, not a blind enable-all configuration.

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

Temporarily save it as `packages/core/src/lint-probe.ts`, run `bun run lint`, and require a nonzero exit with each corresponding diagnostic. Remove it and require the clean command to pass. These were manual qualification probes, not new permanent CI tests.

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
