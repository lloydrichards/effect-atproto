# Effect × AT Protocol

An Effect-first AT Protocol stack. The local demo publishes text posts from two test accounts on separate Personal Data Servers (PDSes) and shows both in one Effect UI timeline.

[Open the live demo](https://atproto.lloydrichards.dev/) to read posts from Alice and Bob without signing in. The Relay verifies both servers' signed commits and the AppView indexes the posts for the timeline.

## Run locally

Install Bun 1.4.2 and Node.js 24 or later, then run from the workspace root.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the [frontend](http://127.0.0.1:13000). Alchemy starts the full demo and generates passwords for `alice.test` and `bob.test` in `.alchemy/local.env`. Choose an account, sign in, and publish to the combined timeline. See the [Alchemy guide](.docs/agents/alchemy.md) for local data and ports.

To see how a Create post moves through the stack, run the demo with [local telemetry and the Activity panel](apps/client/README.md#follow-a-create-post-trace).

| App                               | Local endpoint                                                                 | Role in the stack                                        |
| --------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| [Frontend](apps/client/README.md) | [http://127.0.0.1:13000](http://127.0.0.1:13000)                               | Publish through the account’s PDS and read the timeline. |
| [PDS](apps/pds/README.md)         | [PDS A](http://127.0.0.1:13001/health), [PDS B](http://127.0.0.1:13002/health) | Own account repositories and emit updates.               |
| [Relay](apps/relay/README.md)     | [http://127.0.0.1:13003/health](http://127.0.0.1:13003/health)                 | Follow both PDS streams and publish one combined stream. |
| [AppView](apps/appview/README.md) | [http://127.0.0.1:13004/health](http://127.0.0.1:13004/health)                 | Index repository updates and serve a timeline.           |

## Run the read-only showcase

Run `bun run demo up` with Docker Compose. Open [the viewer](http://127.0.0.1:18080), then run `bun run demo alice create "Hello from Alice"` and `bun run demo bob create "Hello from Bob"`. The [local Compose guide](.docs/agents/compose.md) covers rootless Podman, private presenter access, restart recovery and smoke tests. For [Coolify staging](.docs/agents/coolify.md), use the dedicated Raw Compose file and verify service isolation before routing traffic.

## Data flow

```mermaid
flowchart LR
    UI[Frontend] -->|Account-scoped writes| A[PDS A]
    UI -->|Account-scoped writes| B[PDS B]
    A -->|Repository events| Relay
    B -->|Repository events| Relay
    Relay -->|Combined stream| AppView
    UI -->|Timeline reads| AppView
```

The arrows on the stream path show data flow. The Relay opens the upstream subscriptions to the PDSes, and the AppView subscribes to the Relay. The [two-PDS proof of concept](.docs/research/atproto/two-pds-proof-of-concept.md) defines the acceptance flow and reconnect case.

[effect-atproto](packages/atproto/README.md) owns the shared protocol API. The apps own configuration, runtime composition, and state such as repositories, cursors, and the feed index. The [research bundle](.docs/research/atproto/index.md) records the design and experiments. Start with the [interactive AT Protocol lessons](.docs/research/atproto/stack-walkthrough.md) for a walkthrough of the flow.

## Checks

Install the reference experiment dependencies for linting and Chromium for the [full-stack browser test](apps/client/README.md#build-and-test).

```sh
npm ci --prefix experiments/oauth-reference --ignore-scripts
bun run --cwd apps/client playwright install chromium
bun run check
bun run format:check
bun run test
bun run build
```

See the [project guides](.docs/README.md) for contributor commands. The app templates come from [Stack Effect](https://stack-effect.lloydrichards.dev/). The repository uses Bun, Effect 4.2.0, and TypeScript 7 with type-aware Effect linting.

For a separate [two-way official SDK check](experiments/oauth-reference/README.md#verify-both-directions-for-01), install the experiment with native SQLite support and run `bun run test:interop`.

## Release and demo roadmap

The [0.1.0 tracker](https://github.com/lloydrichards/proj_effect-atproto/issues/31) links implementation proposals, interoperability checks and the Coolify showcase plan. See the [SDK coverage report](.docs/research/atproto/sdks/effect-coverage.md) for measured coverage and the remaining work for each app.

## Prepare the first npm release

The [0.1.0 changelog](packages/atproto/CHANGELOG.md) covers the first release of the [MIT-licensed SDK](packages/atproto/LICENSE). Publishing requires separate maintainer approval after the release PR merges.

1. Review the Changesets version, changelog and lockfile together. Run `bun run check`, `bun run test` and the [interoperability checks](experiments/oauth-reference/README.md#verify-both-directions-for-01).
2. Run `bun run --cwd packages/atproto pack:check` to test both clean installs, the published examples and the browser build. Review the file list with `npm pack --dry-run` from `packages/atproto`.
3. Sign in to the npm maintainer account with two-factor authentication enabled. Check the name with `npm view effect-atproto version --registry=https://registry.npmjs.org`. A 404 means npm has no public package under that name at the time of the check.
4. From `packages/atproto` at the merged release commit, run `npm publish --access public`. To approve the upload separately, run `npm stage publish` and approve the staged package with 2FA. [Publishing an unscoped npm package](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/)
5. In a fresh directory, run `npm install effect-atproto@0.1.0 effect@4.2.0` and try the [public profile example](packages/atproto/README.md#read-a-public-profile). Check that the response identifies `bsky.app`.

For later releases, run `bun run changeset version` and `bun install --lockfile-only` in the release PR. Configure trusted publishing for `lloydrichards/proj_effect-atproto` using the exact release workflow filename. Use a GitHub-hosted runner and npm 11.5.1 or later. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
