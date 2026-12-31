# Release effect-atproto

## Record a change

Run `bun run changeset` at the repository root. Select `effect-atproto` for changes to any entry point. Describe what users need to do. Skip private implementation details, examples and CI changes.

[Core](../packages/core), [OAuth](../packages/oauth) and [Bluesky](../packages/bsky) stay private. The [distribution](../packages/effect-atproto) owns the public exports, peers, version and changelog. Its build compiles core into `dist/`, OAuth into `dist/oauth/` and Bluesky into `dist/bsky/`. The internal `#core` import resolves to the private core workspace in development and to the same root entry as `effect-atproto` in the tarball.

Preview the next release with `bun run changeset status --verbose`. The open [npm scope request](https://github.com/lloydrichards/effect-atproto/issues/149) is independent of this release.

## Review before merging

1. On the Changesets release PR, check the version and changelog in `packages/effect-atproto` and the matching `bun.lock` entry. If CI reports `action_required`, review the changes and select **Approve workflows to run** on the PR. Before merging, confirm that both `check` and `interop` passed on the latest release commit.
2. Run `bun run changeset publish-plan` on that checkout. Expect only `effect-atproto`, public under `latest`.
3. Run `bun run check`, `bun run test`, `bun run docs:check` and `bun run test:interop`. The [interop suite](../test/reference-pds/README.md) includes `pack:check --discovery`. It compiles generated Lexicons in a clean consumer, exercises Statusphere against a stock PDS and checks the browser and Node adapters with their respective optional peers. For storage changes, also run `bun run --cwd apps/pds test:storage`.
4. With maintainer access, run `npm trust list effect-atproto`. Confirm that the [trusted publisher](https://docs.npmjs.com/trusted-publishers/) allows publishing from `lloydrichards/effect-atproto` through `release.yml`.

**Merging the release PR authorizes publication.** The [release workflow](../.github/workflows/release.yml) waits for CI on the merged commit, builds the combined package and publishes it with GitHub OIDC.

## Verify publication

```sh
version=$(node -p 'require("./packages/effect-atproto/package.json").version')
test "$(npm view effect-atproto@latest version)" = "$version" || exit 1
npm view "effect-atproto@$version" dist.integrity dist.attestations
gh release view "effect-atproto@$version"
```

Run the [quickstart](../packages/effect-atproto/README.md) in a clean project and preview a [Bluesky post](../examples/bluesky-bot/README.md) offline.

If publication failed before npm accepted the version, rerun the original Release workflow. Use a manual retry only when `main` still has the requested version, there are no pending changesets and the publish plan contains only that release. If npm already has the version, repair any missing tag or GitHub release separately.
