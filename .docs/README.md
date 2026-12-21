# Project guides

For installation and package locations, see the [project README](../README.md). The [experiment guide](../experiments/README.md) maps lessons and probes to their source files, dependencies and generated outputs.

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

## Checks

After [installing the workspace](../README.md#run-locally), install the reference dependencies for linting and Chromium for the [browser suite](../apps/client/README.md#build-and-test).

```sh
npm ci --prefix experiments/oauth-reference --ignore-scripts
bun run --cwd apps/client playwright install chromium
bun run check
bun run format:check
bun run test
bun run build
```

For the [two-way SDK interoperability check](../experiments/oauth-reference/README.md#verify-both-directions-for-01), run `npm ci --prefix experiments/oauth-reference` with install scripts enabled to build native SQLite bindings. Then run `bun run test:interop`.

See the [SDK guide](../packages/atproto/GUIDE.md#develop) for package checks and the [release checklist](../.changeset/README.md) for publishing. The app templates come from [Stack Effect](https://stack-effect.lloydrichards.dev/).

## Research

Start with the [interactive AT Protocol lessons](research/atproto/stack-walkthrough.md).
[AT Protocol for frontend engineers](research/atproto/getting-started.md) explains the roles in the Effect stack.
The [SDK coverage report](research/atproto/sdks/effect-coverage.md) maps supported operations and limitations. The [0.1.0 roadmap](https://github.com/lloydrichards/proj_effect-atproto/issues/31) tracks the [package release](https://github.com/lloydrichards/proj_effect-atproto/issues/25) and [community walkthrough](https://github.com/lloydrichards/proj_effect-atproto/issues/26).

[Effect AT Protocol stack research](research/atproto/index.md) is an Open
Knowledge Format bundle. The [two-PDS proof of concept](research/atproto/two-pds-proof-of-concept.md)
maps the first demo. Use the repository's `$okf` skill to update the bundle and
`$okf-validate` to check it.

From the workspace root:

```sh
bunx okf-graph validate .docs/research/atproto --json
bunx okf-graph graph path .docs/research/atproto two-pds-proof-of-concept research-questions
```

## Guides

Run `rg --files .docs` from the workspace root to find project guides. You can edit the link labels and descriptions. Keep the Guides heading and link destinations so `stack-effect add` can find the entries.

- [Testing](agents/testing.md) — Set up and run Vitest tests in a package.
- [Impeccable for Codex](agents/impeccable/README.md) — Review the viewer, understand the project hooks and refresh the skill.
- [Docker Compose showcase](agents/compose.md) — Run the isolated demo locally.
- [Coolify staging](agents/coolify.md) — Rehearse the hosted stack, verify isolation and publish the viewer through Caddy.
- [Alchemy stack](agents/alchemy.md) — Run the complete demo locally.
- [Lint policy and evaluation](agents/linting.md) — Strict Effect linting, workshop comparison, and qualified generator gaps.
