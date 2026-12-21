# Release effect-atproto

[Published package](https://www.npmjs.com/package/effect-atproto) · [Changelog](../packages/atproto/CHANGELOG.md) · [Release workflow](../.github/workflows/release.yml)

## Record a change

Run `bun run changeset` from the workspace root. Select `effect-atproto`, choose the version bump and describe the change for SDK users. Commit the generated Markdown file with the change. Private workspaces, CI and repository maintenance need no release entry.

Preview the plan with `bun run changeset status --verbose --since=origin/main`. CI checks the changeset format and allows PRs without a changeset.

## Review the release PR

On pushes to `main`, Changesets opens or updates a PR from `changeset-release/main` when releases are pending. Its `bun run release:version` command consumes the changesets, updates the SDK version and changelog, and refreshes `bun.lock`.

Review those files. If GitHub displays **Approve workflows to run**, approve the CI run. Merge the PR once the checks pass. Merging does not publish to npm.

## Publish from main

Wait for the **CI** push run on the merged commit to pass. Check the version and run the [Release workflow](https://github.com/lloydrichards/proj_effect-atproto/actions/workflows/release.yml) with that exact version, without a leading `v`. From a checkout of the reviewed commit you can use the CLI.

```sh
version=$(node -p 'require("./packages/atproto/package.json").version')
bun run changeset publish-plan
gh workflow run release.yml --ref main -f version="$version"
```

The workflow stops if a version bump is pending, the Git tag already exists, or the publish plan differs from the one approved public SDK version. Empty changesets do not block publishing. A read-only job builds the tarball. A separate job publishes that artifact to npm with provenance and creates the `effect-atproto@<version>` tag and GitHub Release.

After the run succeeds, verify both destinations.

```sh
npm view "effect-atproto@$version" version dist.integrity
gh release view "effect-atproto@$version"
```

If a run fails after npm accepts the version, check the tag and GitHub Release against the run's commit before restoring missing release metadata. Published npm versions cannot be reused.

## Maintainer settings

- GitHub Actions needs **Allow GitHub Actions to create and approve pull requests**. Keep the default token read-only. The version job requests its own write permissions.
- Run `npm trust list effect-atproto` with 2FA to check the [trusted publisher](https://docs.npmjs.com/trusted-publishers/). It must permit `npm publish` for `lloydrichards/proj_effect-atproto`, workflow `release.yml`, with no environment. Only the publish job requests `id-token: write`. No npm token is needed.
