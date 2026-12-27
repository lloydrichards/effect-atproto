# Release the SDKs

## Record a change

Run `bun run changeset` from the root for SDK changes. Select the packages you changed and describe what users need to do. Skip private workspaces, examples and CI changes.

Core and bsky share one version. Changesets applies the largest bump to both, even for a patch to just one. It updates bsky's exact core peer automatically. Preview the bumps with `bun run changeset status --verbose`.

## Before the first scoped release

Confirm scope ownership and publishing rights in [#149](https://github.com/lloydrichards/effect-atproto/issues/149). [npm requires existing packages](https://docs.npmjs.com/cli/v11/commands/npm-trust/) to configure trust. Have the maintainer register both names with a public prerelease such as `0.3.0-rc.0` under `next`. Reserve `0.3.0` for the trusted workflow.

For each package, configure an [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) for `lloydrichards/effect-atproto`, workflow `release.yml`, with permission for `npm publish`. The workflow uses GitHub OIDC and npm generates provenance.

## Review the release

1. Check both changelogs, versions, the core peer and `bun.lock` in the Changesets PR.
2. From that checkout, run `bun run changeset publish-plan`. Expect only `@effect-atproto/core` followed by `@effect-atproto/bsky`, both public under `latest`.
3. Merge when CI passes and both publishers are ready. The [release workflow](../.github/workflows/release.yml) waits for CI on the merged commit before packing.

## Verify publication

Check both npm versions, integrity and provenance, then verify the matching GitHub releases and run the quickstarts in a clean project.

```sh
version=$(node -p 'require("./packages/core/package.json").version')
for sdk in @effect-atproto/core @effect-atproto/bsky; do
  test "$(npm view "$sdk@latest" version)" = "$version" || exit 1
  npm view "$sdk@$version" dist.integrity dist.attestations
  gh release view "$sdk@$version"
done
```

If only core was published, wait for npm to show its expected version. On the original Release run, choose [Re-run all jobs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs). This rebuilds the publish plan for the original commit, with only bsky left to publish.

Use a new manual run only if `main` still has that version, no pending SDK changesets and `bun run changeset publish-plan` lists only bsky. If npm already has both versions, repair any missing tags or GitHub releases separately.
