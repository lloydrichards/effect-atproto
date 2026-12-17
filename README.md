# Effect × AT Protocol

An Effect-first AT Protocol stack. The local demo publishes text posts from two test accounts on separate Personal Data Servers (PDSes) and shows both in one Effect UI timeline.

## Run locally

Install Bun 1.4.2 and Node.js 24 or later, then run from the workspace root.

```sh
bun install --frozen-lockfile
npm ci --prefix experiments/oauth-reference --ignore-scripts
bun run dev
```

Open the [frontend](http://127.0.0.1:3000). The development command starts two instances of the same PDS app. To enable publishing and timeline reads, provision the two accounts and configure the Relay and AppView using the [browser demo setup](apps/client/README.md#run-the-two-pds-demo).

| App                               | Local endpoint                                                               | Role in the stack                                                         |
| --------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [Frontend](apps/client/README.md) | [http://127.0.0.1:3000](http://127.0.0.1:3000)                               | Publish through the account’s PDS and read the timeline from the AppView. |
| [PDS](apps/pds/README.md)         | [PDS A](http://127.0.0.1:9001/health), [PDS B](http://127.0.0.1:9002/health) | Own account repositories and emit updates.                                |
| [Relay](apps/relay/README.md)     | [http://127.0.0.1:9003/health](http://127.0.0.1:9003/health)                 | Follow both PDS streams and publish one combined stream.                  |
| [AppView](apps/appview/README.md) | [http://127.0.0.1:9004/health](http://127.0.0.1:9004/health)                 | Index repository updates and serve a timeline.                            |

Health responses report liveness and configured upstream origins. The [PDS app](apps/pds/README.md#enable-protected-writes-and-public-repo-events) can also sign protected text-post writes and stream committed repository events for configured test accounts.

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

[packages/atproto](packages/atproto/README.md) owns the shared protocol API. The apps own configuration, runtime composition, and state such as repositories, cursors, and the feed index. The [research bundle](.docs/research/atproto/index.md) records the design and experiments. Start with the [interactive AT Protocol lessons](.docs/research/atproto/stack-walkthrough.md) for a walkthrough of the flow.

## Checks

Install Chromium for the [full-stack browser test](apps/client/README.md#build-and-test) before running the test suite.

```sh
bun run check
bun run format:check
bun run test
bun run build
```

See the [project guides](.docs/README.md) for contributor commands. The app templates come from [Stack Effect](https://stack-effect.lloydrichards.dev/). The repository uses Bun, Effect 4.2.0, and TypeScript 7 with type-aware Effect linting.
