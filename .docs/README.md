# Project guides

For installation and package locations, see the [project README](../README.md). See the [test guide](agents/testing.md) for the interoperability suites.

For version-matched Effect APIs and coding conventions, see [Effect guidance](agents/effect-guidance.md).

See the [0.4.0 roadmap](https://github.com/lloydrichards/effect-atproto/issues/171) for completed work and the [SDK overview](../README.md#whats-new-in-040) for the new entry points. Use the [release checklist](../.changeset/README.md) to review and publish a version.

For SDK examples, start with [the documentation site](../apps/docs/README.md). The [0.3.0 API design](public-api-design-0.3.0.md) records the accepted contracts. The [public API audit](public-api-audit.md) records module decisions and TypeScript declaration measurements.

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

## GitHub social preview

The [project README](../README.md) uses the [1280 × 640 repository card](social-preview.png). After editing [the layout](social-preview.html) or the shared logo and illustration, render the card from the workspace root with Chromium installed.

```sh
bun run playwright screenshot --viewport-size=1280,640 .docs/social-preview.html .docs/social-preview.png
```

Upload the PNG under **Settings → Social preview** on GitHub to update repository link previews.

## Research

The [research index](research/atproto/index.md) links to protocol references, design decisions and experiments. See [network services](research/atproto/protocol/network-services.md) for the roles in the stack and [mixed-server replay](research/atproto/two-pds-proof-of-concept.md#mixed-server-replay) for the recovery checks. Use `$okf` to update the Open Knowledge Format bundle and `$okf-validate` to check it.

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
- [Lint policy](agents/linting.md) — Run Effect checks, review JEV findings and tighten lint rules.
