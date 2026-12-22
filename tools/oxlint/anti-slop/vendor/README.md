# Third-party Oxlint rules

These four ports run directly from TypeScript. The [plugin registry](../../../../oxlint.config.ts) and [coverage table](../../ratchet.ts) are the entry points for enforcement. Read [upstream revisions and local changes](../UPSTREAM.md#third-party-plugins) before updating a port. The separate `eslint-stylistic` directory supports the original anti-slop plugin.

## Examples for writing a rule

| Task                                       | Source to read                                                             | Pattern                                                                                       |
| ------------------------------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Match one method call                      | [Enfect promise rule](enfect/rules/effect-promise-vs-trypromise.ts)        | Use the existing [member matcher](effect-oxlint/runtime/Rule.ts) for simple syntactic checks. |
| Resolve aliased imports and local bindings | [Eager acquisition](effect-oxlint/rules/no-eager-acquire.ts)               | Collect imported namespace names, then check visibility at each call.                         |
| Track context across nested visitors       | [Conditional assertions](enfect/rules/avoid-expect-in-if.ts)               | Track entry and exit with a per-file Ref.                                                     |
| Delay reporting until the file is complete | [Fixed sleeps](landmines/rules/no-fixed-sleep.ts)                          | Collect candidate sleeps and account for fake timers at program exit.                         |
| Follow test helpers                        | [Assertionless tests](ai-guard/rules/ai-patterns/no-assertionless-test.ts) | Resolve imports and examine helper calls before deciding whether the test asserts anything.   |

For a new workspace rule, keep the implementation outside the upstream ports. Use the smallest matching example, check aliases and shadowing when names matter, and include a valid counterexample. The [maintenance skill](../../../../.agents/skills/maintain-anti-slop/SKILL.md) covers registration and [the ratchet skill](../../../../.agents/skills/ratchet-anti-slop-rule/SKILL.md) covers rollout.

## Check a change

- `bun run lint:rules` compiles all four entry points and runs the [diagnostic examples](../../check-ratchet.mjs) with the installed linter.
- `bun run lint:audit --json` measures all ratcheted rules in full-file mode. `bun run lint:ratchet --rule enfect/yield-in-for-loop --area sdk` lists locations for one rule and area.
- `bun run lint:enforcement` checks that each named exception still has a matching diagnostic. `bun run check` runs the normal policy and workspace checks.
