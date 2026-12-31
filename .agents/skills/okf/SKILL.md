---
name: okf
description: Record a durable AT Protocol decision, constraint or research finding in this repository's Open Knowledge Format bundle. Use when a change affects how future work should be designed or reviewed.
---

# Record a decision or finding

Start at the [research index](../../../.docs/research/atproto/index.md). Read the likely owner and the primary evidence together. If the answer is unchanged, leave the bundle alone.

## Decide what belongs

Keep a finding when it changes a future choice. Explain what was decided, why the alternative failed or cost more, where the decision applies and what evidence could change it. Separate accepted policy from observations. If the implementation conflicts with a decision, report the conflict. Only a superseding decision changes policy.

For example, keep the finding that a valid signature can accompany an incomplete repository export. The setup instructions and run output can stay in Git history.

Leave usage in guides and examples, current behavior in code and tests, planned work in issues and release history in the changelog. Keep an unresolved question beside the decision it limits. Skip progress reports, API inventories, version snapshots and measurements that support no decision.

## Write once and cite selectively

Put the answer in one concept. Link to it from other concepts with relative Markdown links. Add a page only for a distinct question with no suitable owner. Give it a nonempty YAML `type` and link it from the index.

Use the bundle version in the root index. Put evidence outside the bundle in `sources[].resource`. Resolve file paths from the concept. Reuse source IDs and footnotes for retained claims and preserve custom metadata.

Cite the specification for a protocol constraint and the accepted decision for a tradeoff. Pin external implementation comparisons to the revision inspected. Cite an archived experiment only when it still explains a choice. Check that the cited passage supports the claim, especially for line ranges. Avoid duplicating source URLs in prose.

Run the [OKF validation skill](../okf-validate/SKILL.md) after editing. Report the decision, its owner, any material uncertainty and the validation result.
