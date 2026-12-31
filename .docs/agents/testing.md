# Testing

Prefer an end-to-end check of the public behavior. For a read-only example, run it against a public service and record the result. Keep a focused test for cases that are unsafe or hard to reproduce there, such as malformed input or protocol limits. See the [testing skill](../../.agents/skills/atproto-testing/SKILL.md) for placement and assertions.

## Checks

After [installing the workspace](../../README.md#run-locally), install the reference PDS and Chromium for the [browser suite](../../apps/client/README.md#build-and-test).

```sh
npm ci --prefix test/reference-pds --ignore-scripts
bun run --cwd apps/client playwright install chromium
bun run check
bun run format:check
bun run test
bun run build
```

Run the [repository explorer](../../examples/repo-explorer/README.md) to check public reads. The [Bluesky bot](../../examples/bluesky-bot/README.md) previews a post locally by default. Publishing requires a dedicated test account.

For the [two-way SDK interoperability check](../../test/reference-pds/README.md#verify-discovery-and-sync), run `npm ci --prefix test/reference-pds` with install scripts enabled to build native SQLite bindings. Install Chromium as above for the [stock OAuth session tests](../../test/reference-pds/README.md#check-the-oauth-session-lifecycle). Then run `bun run test:interop`.

See the [SDK guide](../../packages/effect-atproto/GUIDE.md#develop) for package checks and the [release checklist](../../.changeset/README.md) for publishing. The app templates come from [Stack Effect](https://stack-effect.lloydrichards.dev/).
