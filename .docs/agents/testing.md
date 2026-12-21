# Testing

Put package tests in the workspace's `test/` directory and exercise its public API. See the [testing skill](../../.agents/skills/atproto-testing/SKILL.md) for placement, naming, and observable assertions.

When adding a package’s first tests, add `"test": "vitest run"` to its `package.json` scripts. Run `bun run test` from that package.

## Checks

After [installing the workspace](../../README.md#run-locally), install the reference dependencies for linting and Chromium for the [browser suite](../../apps/client/README.md#build-and-test).

```sh
npm ci --prefix experiments/oauth-reference --ignore-scripts
bun run --cwd apps/client playwright install chromium
bun run check
bun run format:check
bun run test
bun run build
```

For the [two-way SDK interoperability check](../../experiments/oauth-reference/README.md#verify-both-directions-for-01), run `npm ci --prefix experiments/oauth-reference` with install scripts enabled to build native SQLite bindings. Then run `bun run test:interop`.

See the [SDK guide](../../packages/atproto/GUIDE.md#develop) for package checks and the [release checklist](../../.changeset/README.md) for publishing. The app templates come from [Stack Effect](https://stack-effect.lloydrichards.dev/).
