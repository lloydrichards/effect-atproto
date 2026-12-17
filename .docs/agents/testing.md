# Testing

Put package tests in the workspace's `test/` directory and exercise its public API. See the [testing skill](../../.agents/skills/atproto-testing/SKILL.md) for placement, naming, and observable assertions.

When adding a package’s first tests, add `"test": "vitest run"` to its `package.json` scripts. Run `bun run test` from that package.
