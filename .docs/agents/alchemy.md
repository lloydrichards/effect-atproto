# Alchemy stack

From the workspace root, run `bun run dev`. The [Alchemy stack](../../alchemy.run.ts) starts both PDSes, the Relay, AppView, and Vite. Open the [frontend](http://127.0.0.1:13000) and sign in as `alice.test` or `bob.test`. The first launch generates their passwords and repository signing keys in `.alchemy/local.env`. Use `PDS_A_PASSWORD` for Alice and `PDS_B_PASSWORD` for Bob.

The root script builds the SDK, runs [credential initialization](../../infra/Dev.ts) and launches Alchemy with the generated environment file. Pass Alchemy options to `bun run dev`. The initializer leaves an existing file untouched. Key generation and validation use the same version of `@noble/curves` as `@atproto/crypto`.

The four Bun servers each own a SQLite file under `.alchemy/`. Keep those files and `.alchemy/local.env` to reopen the demo after a restart. The OAuth issuers hold sessions in memory, so sign in again after a PDS restarts.

## Local composer data flow

The browser publishes to the signed-in account's personal data server (PDS). The Relay subscribes to both PDSes and verifies their commits. The AppView subscribes to the Relay and indexes posts for the timeline.

```mermaid
flowchart LR
    UI[Frontend] -->|Write| A[PDS A]
    UI -->|Write| B[PDS B]
    A -->|Events| Relay
    B -->|Events| Relay
    Relay -->|Verified stream| AppView
    AppView -->|Timeline| UI
```

In the [read-only showcase](compose.md), only the private presenter sends writes. See the [replay rules](../research/atproto/protocol/synchronization.md#why-replay-stays-in-the-application) for recovery after disconnects.

## Local endpoints

| App                                     | Local endpoint                                                                 | Role in the stack                                        |
| --------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| [Frontend](../../apps/client/README.md) | [http://127.0.0.1:13000](http://127.0.0.1:13000)                               | Publish through the account’s PDS and read the timeline. |
| [PDS](../../apps/pds/README.md)         | [PDS A](http://127.0.0.1:13001/health), [PDS B](http://127.0.0.1:13002/health) | Own account repositories and emit updates.               |
| [Relay](../../apps/relay/README.md)     | [http://127.0.0.1:13003/health](http://127.0.0.1:13003/health)                 | Follow both PDS streams and publish one combined stream. |
| [AppView](../../apps/appview/README.md) | [http://127.0.0.1:13004/health](http://127.0.0.1:13004/health)                 | Index repository updates and serve a timeline.           |

The OAuth issuers use ports 13005 and 13006. If any port is busy, set `STACK_PORT` to another base. SQLite filenames include the base port because repository identities and replay checkpoints are tied to their origins.

See the [frontend test instructions](../../apps/client/README.md#build-and-test) for the browser suite.
