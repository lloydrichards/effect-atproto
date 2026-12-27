# Project instructions

> [!WARNING]
> **Early alpha. No backward compatibility or migrations, even for released features.**
> Assume there are no active users. Make breaking changes as needed. Update APIs, data formats, callers, examples and docs together. Delete superseded code and decline review suggestions to preserve old behavior.
>
> Only consider compatibility and migrations once the maintainer explicitly declares beta. Neither an npm release nor an announcement in Effect channels changes this policy on its own.

Run `bun run check` from the workspace root. Before changing a feature, read its [project guide](.docs/README.md) and the README in the app or package you are changing.

## Viewer and research

For UI work, use the [Impeccable skill](.agents/skills/impeccable/SKILL.md). Check both the local composer and the [read-only viewer](apps/client/README.md#production-viewer) when changing shared components. See [Impeccable setup](.docs/agents/impeccable/README.md) for the Codex hooks and local artifacts.

For research updates, start at the [OKF index](.docs/research/atproto/index.md). Use [okf](.agents/skills/okf/SKILL.md) to record decisions, [okf-dream](.agents/skills/okf-dream/SKILL.md) to consolidate findings, and [okf-validate](.agents/skills/okf-validate/SKILL.md) to check the bundle.

## Package conventions

Use the [package design skill](.agents/skills/atproto-design/SKILL.md) for public and internal module boundaries, the [testing skill](.agents/skills/atproto-testing/SKILL.md) for public API coverage, and the [JSDoc skill](.agents/skills/atproto-jsdocs/SKILL.md) for public declarations. See [coding taste](.agents/TASTE.md) for TypeScript and Effect conventions.

## Lint rules

Use [maintain-anti-slop](.agents/skills/maintain-anti-slop/SKILL.md) when importing or updating a plugin. Use [ratchet-anti-slop-rule](.agents/skills/ratchet-anti-slop-rule/SKILL.md) to measure findings and expand enforcement.

## Work with Effect

Before changing Effect code, read the [Effect guidance](.docs/agents/effect-guidance.md) and start API lookups in the version-matched `.references/effect/LLMS.md`.

## Compare AT Protocol implementations

Use the [SDK assessment](.docs/research/atproto/sdks/effect-coverage.md) for the package map and tested revisions. Keep upstream source in the ignored `.references/` directory, separate from workspace dependencies. From the root, set `repo` to the needed Bluesky repository and run the following commands.

```sh
repo=atproto
path=".references/$repo"
if [ -d "$path/.git" ]; then
  git -C "$path" fetch --depth 1 origin main
else
  git clone --depth 1 "https://github.com/bluesky-social/$repo.git" "$path"
fi
git -C "$path" rev-parse HEAD origin/main
```

Fetching leaves the working files at `HEAD`. For a current comparison, inspect `origin/main` with `git show` or switch a clean reference checkout with `git -C "$path" switch --detach origin/main`. Record the commit you read.

| Repository              | Where to look                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `atproto`               | `packages/README.md`, package exports, source and tests under `packages/`, and `lexicons/com/atproto` |
| `bsky`                  | `packages/sdk`, `packages/jetstream`, and the `app.bsky` and `chat.bsky` documents under `lexicons/`  |
| `indigo`                | Go Relay in `cmd/relay`, Tap in `cmd/tap`, and verification in `atproto/repo`                         |
| `atproto-interop-tests` | Syntax, data model, Lexicon, firehose and repository fixtures                                         |

Run `bun run test:fixtures` for pinned syntax and data-model cases. With `atproto-interop-tests` checked out, add `--reference` to compare its fixtures. See the [interop guide](test/interop/README.md) for the update procedure.

For installed behavior, check the lockfile and read the matching release. For example, to inspect the optional repository peer without changing the checkout, run the following commands with the version from `packages/core/package.json`.

```sh
tag='@atproto/repo@0.13.0'
git -C .references/atproto fetch --depth 1 origin tag "$tag"
git -C .references/atproto show "$tag:packages/repo/src/index.ts"
```

If a tag is unavailable, inspect the installed package. Resolve disagreements against the [protocol specifications](https://atproto.com/specs/atp) and record any differences from the SDK or fixtures.
