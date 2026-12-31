---
name: okf-dream
description: Audit and consolidate the AT Protocol OKF bundle after development. Use for review-only assessments or requested cleanup of stale research, duplicate decisions and temporary artifacts.
---

# Consolidate research around durable decisions

For review-only requests, propose changes and leave files untouched. Start at the [research index](../../../.docs/research/atproto/index.md). Use the [OKF writing criteria](../okf/SKILL.md) to decide what deserves a permanent home.

## Review the evidence

Read related pages together. Compare their claims with accepted decisions, maintained callers and tests. Use Git history to distinguish removed experiments from current behavior. If a source changed, inspect the cited passage before treating a claim as stale.

- Keep concise decisions, rationale, exceptions and conditions for revisiting them. Leave accurate pages alone.
- Merge scattered findings into the concept that owns the question. Keep observations distinct from policy. A controlled response, a live issuer and an archived experiment support different claims.
- Remove duplicate tutorials, dependency surveys, temporary measurements and completed work lists. Delete a page when nothing unique remains. Git history preserves the original investigation.

Preserve unresolved evidence that changes a decision. If code and accepted policy disagree, document the difference and flag it. Never infer a new policy from an implementation change alone.

## Retire pages and sources together

Search the whole repository for retired IDs, paths and headings, including guide links and graph commands. Check known external consumers. Redirect maintained callers to the surviving concept or guide. A historical permalink pinned to an earlier commit can stay. Flag any live external link that still needs migration.

Keep relative Markdown links between concepts. Rebase moved `sources[].resource` paths. Preserve custom metadata and the source IDs and footnotes for surviving claims. Resolve ID collisions when merging. Drop citations that supported only removed material. Check the cited passage against the claim before retaining a moving link or replacing it with a commit permalink.

## Verify the result

Run the [OKF validation skill](../okf-validate/SKILL.md). Also check incoming links, section anchors, local evidence paths and any changed graph examples. Graph validation alone cannot establish that a source still supports its claim.

Summarize what moved, what was removed without replacement and any unresolved conflicts or link migrations. Keep the cleanup report out of the bundle.
