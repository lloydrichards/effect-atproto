---
name: maintain-anti-slop
description: Import, update or adapt vendored anti-slop Oxlint rules for this repository. Use when changing plugin code, upstream provenance or plugin registration.
---

# Maintain the vendored Oxlint plugins

Start with [UPSTREAM.md](../../../tools/oxlint/anti-slop/UPSTREAM.md), the [plugin registrations](../../../oxlint.config.ts), [shared preset](../../../tools/oxlint/anti-slop.ts) and [workspace overrides](../../../tools/oxlint.rules.ts). For an existing rule's rollout, go straight to [ratcheting](../ratchet-anti-slop-rule/SKILL.md).

1. Compare the local implementation, its recorded upstream base and the proposed revision. Keep pristine source under ignored `.references/`. Record the exact commit, dependencies and license for each imported component. Compare behavior by rule ID, option schema and diagnostic, including renamed rules. Preserve unrelated local changes.
2. Port the selected rule and only its required helpers. Keep the existing Bun, Oxlint and Effect TS-Go entry points. Check for collisions with the local `effect` plugin. Preserve import resolution, `protectedModules`, named Effect functions, public schema types and test-specific behavior. Check helper imports for new runtime dependencies and suppressions.
3. Verify each rule under the installed runner with a failing example and a valid near miss. Exercise aliases, shadowing, nested callbacks and relevant public API patterns. Register boundary fixtures in [check-policy.mjs](../../../tools/oxlint/check-policy.mjs) only for rules loaded by that pass. For new main rules, add the ID to [coverage](../../../tools/oxlint/ratchet.ts) and a pair of examples to [check-ratchet.mjs](../../../tools/oxlint/check-ratchet.mjs). Run `bun run lint:rules` to verify the diagnostic ID and location under the main config.
4. Update provenance, license notices, local deviations and [lint guidance](../../../.docs/agents/linting.md). Compare effective options and counts before and after the port. Follow the [ratchet](../ratchet-anti-slop-rule/SKILL.md) for enforcement. Keep model-backed reviews separate from deterministic lint.

See the [upstream update procedure](https://github.com/K-Mistele/anti-slop/blob/82550e3682368fc31b4490c3891f6c6c8e07436c/skills/install-anti-slop/references/update.md).
