---
name: ratchet-anti-slop-rule
description: Measure an Oxlint rule across this workspace and progressively enforce it by area. Use for lint rollouts, cleanup batches and reviewing whether policy coverage regressed.
---

# Ratchet a lint rule

Read the [lint policy](../../../.docs/agents/linting.md). Identify the behavior to protect and a legitimate counterexample. For a missing plugin or upstream change, use [maintain-anti-slop](../maintain-anti-slop/SKILL.md).

## Check an imported rule

Start with `bun run lint:audit --json` for full counts, including zeros, or `bun run lint:ratchet --rule <plugin/id> --area <owner>` to list locations. These commands force full-file reporting. See [ratchet.ts](../../../tools/oxlint/ratchet.ts) for rule IDs, owner names and promoted areas. Run `bun run lint:rules` to confirm the examples still exercise each rule. For a stacked branch, verify enforcement separately with `ANTI_SLOP_BASE=<parent-sha> bun run lint`. The local default checks working-tree changes against HEAD.

## Measure a candidate outside the ratchet

1. Identify the rule ID, options and owner. The [main config](../../../oxlint.config.ts) runs through Effect TS-Go. The [boundary config](../../../oxlint.policy.ts) runs separately on the targets in [check-policy.mjs](../../../tools/oxlint/check-policy.mjs). Check the effective config on a representative file in each area. Warnings already fail CI.
2. For an unregistered rule, make a temporary sibling of the relevant config with the candidate at error across the intended targets. Preserve plugin registration and other rules. Check later overrides for shadowing. Use the config to enable JS rules, since CLI severity flags can silently miss them. Keep the audit config and output out of the commit.
3. From the root, use `bunx effect-tsgo oxlint -c <config> --format=json <paths>` for the main pass or `bunx oxlint --disable-nested-config -c <config> --format=json <paths>` for boundaries. If the installed plugin supports it, force `ANTI_SLOP_MODE=all` for the inventory. Verify file coverage, exit status and JSON before counting. Confirm a deliberately bad fixture fires and the counterexample passes. A failed plugin or empty target set cannot establish a zero.
4. Count diagnostics for this rule by owner, separating source, tests and tooling. Include checked areas with zero findings. Exclude deliberate diagnostic fixtures from debt counts. Review examples before deciding whether the rule fits the contract.

## Increase coverage

- Preserve existing full enforcement. Enable whole-file errors in clean areas immediately. For noisy areas, use changed-line errors only if the installed wrapper implements that mode. Native and `effecttsgo` rules use clean-area overrides. Keep the full inventory available for both.
- For diff-aware checks use the actual PR base SHA, or the immediate parent branch of a local stack. Check merge-base availability, new files, multiline reports and untouched violations in clean areas. If Git fails, report it and scan the full targets.
- Compare effective rules and options, plugins, file scope, adapter capabilities and fixtures with the base. Never lower severity, expand ignores, add disable comments, introduce casts or snapshot outstanding violations to make a count pass.

## Work one area at a time

Choose one cause and a small batch, usually up to ten sites. Prefer finishing a nearly clean area. Keep one cleanup PR active unless the user requests a stack. Preserve wire behavior, ordering, resource lifetime and performance. Turn false positives into counterexamples and correct the rule before widening it.

Recount with identical targets. At zero, add the owner to the rule in `coverage` and rerun the checks. At global zero, change the entry to `"all"` for a plain error preserving semantic options. Run `bun run check`, `bun run format:check` and affected tests. Report the rule, area, before and after counts, promoted scope and remaining cases. Use reviewer feedback to choose the next batch.

Based on the upstream [ratchet](https://github.com/K-Mistele/anti-slop/tree/82550e3682368fc31b4490c3891f6c6c8e07436c/skills/ratchet-anti-slop-rule) and [control loop](https://github.com/K-Mistele/anti-slop/tree/82550e3682368fc31b4490c3891f6c6c8e07436c/skills/design-control-loop).
