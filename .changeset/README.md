# Release effect-atproto

[Published package](https://www.npmjs.com/package/effect-atproto) · [Changelog](../packages/atproto/CHANGELOG.md) · [Release workflow](../.github/workflows/release.yml)

## Record a change

Run `bun run changeset` from the workspace root. Select `effect-atproto`, choose the version bump and describe the change for SDK users. Commit the generated Markdown file with the change. Private workspaces, CI and repository maintenance need no release entry.

Preview the plan with `bun run changeset status --verbose --since=origin/main`. CI checks the changeset format and allows PRs without a changeset.

## Review the release PR

On pushes to `main`, Changesets opens or updates a PR from `changeset-release/main` when releases are pending. Its `bun run release:version` command consumes the changesets, updates the SDK version and changelog, and refreshes `bun.lock`.

Review those files. If GitHub displays **Approve workflows to run**, approve the CI run. **Merge the release PR when you're ready to publish.** The [Release workflow](https://github.com/lloydrichards/effect-atproto/actions/workflows/release.yml) checks that the SDK version changed in a PR from this repository's `changeset-release/main` branch opened by `github-actions[bot]`.

The workflow waits up to 30 minutes for **CI** to pass on that exact push to `main`. A read-only job checks that no version bumps remain and packs the SDK. The publish plan must contain only the new public `effect-atproto` version tagged `latest`. Empty changesets do not block publishing.

The version and publish jobs each queue runs so a later push can’t replace a waiting release. Just before publishing, the workflow checks that the version is newer than both npm’s `latest` and all existing `effect-atproto@<version>` Git tags. It publishes the packed artifact with provenance and creates the Git tag and GitHub Release.

## Verify a release

From a checkout of the release commit, check the published version, integrity and GitHub Release.

```sh
version=$(node -p 'require("./packages/atproto/package.json").version')
npm view "effect-atproto@$version" version dist.integrity dist.attestations
gh release view "effect-atproto@$version"
```

## Retry a failed release

Check npm first. If npm already accepted the version, restore any missing Git tag or GitHub Release at the original commit. Published versions cannot be reused.

If the version is unpublished and still newer than `latest`, fix the failure. For `ENEEDAUTH`, check the trusted publisher below, especially after a repository rename.

Retry from the original workflow run so the commit stays the same.

- If `publish` failed and the packed artifact is still available, choose **Re-run failed jobs**.
- The artifact expires after one day. If it expired or was deleted, rerun `pack` and its dependent jobs or choose **Re-run all jobs** to rebuild it. Retrying `publish` alone would reuse the missing artifact ID.

To publish manually from the current `main`, review its changes and confirm the publish plan from a matching checkout. Supply the exact version without a leading `v`. The same CI, package and tag checks apply.

```sh
version=$(node -p 'require("./packages/atproto/package.json").version')
bun run changeset publish-plan
gh workflow run release.yml --ref main -f version="$version"
```

## Maintainer settings

- GitHub Actions needs **Allow GitHub Actions to create and approve pull requests**. Keep the default token read-only. The version job requests its own write permissions.
- Run `npm trust list effect-atproto` with 2FA to check the [trusted publisher](https://docs.npmjs.com/trusted-publishers/). It must permit `npm publish` for `lloydrichards/effect-atproto`, workflow `release.yml`, with no environment. Only the publish job requests `id-token: write`. No npm token is needed in GitHub.

If the connection is missing, sign in as an npm package maintainer and run the following command. After a repository rename, remove the obsolete connection once the new one is listed.

```sh
npm trust github effect-atproto --repo=lloydrichards/effect-atproto \
  --file=release.yml --allow-publish --no-allow-stage-publish
```
