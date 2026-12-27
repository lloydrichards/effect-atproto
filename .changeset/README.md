# Release the SDKs

## Record a change

Run `bun run changeset` from the repository root for a change that affects SDK users. Select the affected packages, choose a version bump for each, and describe what users need to do. Commit the generated Markdown file with the change. Skip this step for private workspaces, examples, and CI changes.

Preview the version bumps with `bun run changeset status --verbose --since=origin/main`.

## Review the release

1. In the Changesets PR, check each package's version, changelog, and peer dependencies against the changesets. Review `bun.lock` for unexpected updates.
2. Run `bun run changeset publish-plan` from the release checkout. Confirm the package names, versions, public access, and distribution tags.
3. Before merging, check CI and confirm that the [release workflow](../.github/workflows/release.yml) and each package's [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) cover the plan.

## Verify publication

Before promoting the docs to production, verify that each quickstart installs the intended release from npm. For core, run these checks from the release checkout.

```sh
version=$(node -p 'require("./packages/core/package.json").version')
test "$(npm view @effect-atproto/core@latest version)" = "$version"
npm view "@effect-atproto/core@$version" dist.integrity dist.attestations
```

If publication stops partway through, check npm before retrying. A published version cannot be reused.
