# Changesets

Run `bun run changeset` from the workspace root to record a user-visible change to `effect-atproto`. Changesets version the library and write its changelog. The private demo apps and shared configuration are excluded from the release plan.

The [SDK coverage report](../.docs/research/atproto/sdks/effect-coverage.md) maps supported operations and limitations. The [0.1.0 roadmap](https://github.com/lloydrichards/proj_effect-atproto/issues/31) tracks the [package release](https://github.com/lloydrichards/proj_effect-atproto/issues/25) and [community walkthrough](https://github.com/lloydrichards/proj_effect-atproto/issues/26).

## Prepare the first npm release

The [0.1.0 changelog](../packages/atproto/CHANGELOG.md) covers the first release of the [MIT-licensed SDK](../packages/atproto/LICENSE). Publishing requires separate maintainer approval after the release PR merges.

1. Review the Changesets version, changelog and lockfile together. Run `bun run check`, `bun run test` and the [interoperability checks](../experiments/oauth-reference/README.md#verify-both-directions-for-01).
2. Run `bun run --cwd packages/atproto pack:check` to test both clean installs, the published examples and the browser build. Review the file list with `npm pack --dry-run` from `packages/atproto`.
3. Sign in to the npm maintainer account with two-factor authentication enabled. Check the name with `npm view effect-atproto version --registry=https://registry.npmjs.org`. A 404 means npm has no public package under that name at the time of the check.
4. From `packages/atproto` at the merged release commit, choose one publication path.
   - [Publish directly](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/) with `npm publish --access public`.
   - For [staged publishing](https://docs.npmjs.com/staged-publishing/#prerequisites), check that `npm --version` reports 11.15.0 or later. Run `npm stage publish`, then review and approve the staged package with 2FA.
5. In a fresh directory, run `npm install effect-atproto@0.1.0 effect@4.2.0` and try the [public profile example](../packages/atproto/README.md#read-a-public-profile). Check that the response identifies `bsky.app`.

## Later releases

Run `bun run changeset version` and `bun install --lockfile-only` in the release PR. Configure trusted publishing for `lloydrichards/proj_effect-atproto` using the exact release workflow filename. Use a GitHub-hosted runner and npm 11.5.1 or later. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

See the [Changesets documentation](https://changesets.dev).
