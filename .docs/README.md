# Project guides

For installation and package locations, see the [project README](../README.md).

For version-matched Effect APIs and coding conventions, see [Effect guidance](agents/effect-guidance.md).

## Commands

Run commands from the project root unless noted. For package-specific commands, see each workspace README.

| Command              | Purpose                                               |
| -------------------- | ----------------------------------------------------- |
| `bun run check`      | Check workspace types and run the configured linter   |
| `bun run build`      | Build workspaces that define a `build` script         |
| `bun run type-check` | Check workspace TypeScript                            |
| `bun run lint`       | Lint source files                                     |
| `bun run format`     | Format files                                          |
| `bun run test`       | Run tests from a package that defines a `test` script |

## Guides

Run `rg --files .docs` from the workspace root to find project guides. You can edit the link labels and descriptions. Keep the Guides heading and link destinations so `stack-effect add` can find the entries.

- [Testing](agents/testing.md) — Set up and run Vitest tests in a package.
- [Lint policy and evaluation](agents/linting.md) — Strict Effect linting, workshop comparison, and qualified generator gaps.
