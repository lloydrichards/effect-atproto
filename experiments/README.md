# Experiments and fixtures

Run commands from the workspace root after `bun install --frozen-lockfile`. These directories hold sources for the [research bundle](../.docs/research/atproto/index.md), browser lessons and interoperability checks. The deployed demo builds from `apps/`, `packages/` and `infra/` with the [demo tools](../tools/demo/).

| Task                                                                                  | Entry point                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Build all three [interactive lessons](../.docs/research/atproto/stack-walkthrough.md) | Run `bun experiments/build-learning-reports.ts`. Each walkthrough uses its own `report.html` template and TypeScript examples. Open `profile-walkthrough.html` in `experiments/profile-walkthrough/dist/` to start.                                          |
| Check the SDK against independent implementations                                     | Follow [oauth-reference](oauth-reference/README.md#verify-discovery-and-sync) for the native SQLite install and `bun run test:interop`. [CI](../.github/workflows/ci.yml) disables install scripts for linting and enables them in the separate interop job. |
| Check the [interoperability baseline](interop/README.md)                              | Run `bun run test:fixtures` offline to check syntax and JSON objects against the nine documented exceptions.                                                                                                                                                 |
| Measure Lexicon and fixture coverage                                                  | Prepare the [reference checkouts](../AGENTS.md#compare-at-protocol-implementations) and run `bun experiments/sdk-coverage.mjs`. Record the revisions alongside the results.                                                                                  |
| Compare XRPC transports                                                               | Run `bun experiments/xrpc/compare.ts`. The [client comparison](../.docs/research/atproto/effect/xrpc-client.md) links to the streaming and OAuth cases.                                                                                                      |
| Verify a signed export or replay after a crash                                        | Follow the [signed-repo guide](signed-repo/README.md) for Bun and Rust setup, fixtures and restart commands.                                                                                                                                                 |

## Local outputs

Keep the templates, source files and lockfiles. Each lesson writes its standalone report under `dist/`. Rebuild all three together to keep the navigation working. The signed repository probes write CARs, SQLite fixtures and Rust build output under `experiments/signed-repo/dist/`.

To reclaim the Rust build cache while preserving the fixtures, run this from the root after the verifier exits.

```sh
cargo clean --manifest-path experiments/signed-repo/verify/Cargo.toml --target-dir experiments/signed-repo/dist/target
```
