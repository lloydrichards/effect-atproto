# Alchemy stack

From the workspace root, run `bun run dev`. The [Alchemy stack](../../alchemy.run.ts) starts both PDSes, the Relay, AppView, and Vite. Open the [frontend](http://127.0.0.1:13000) and sign in as `alice.test` or `bob.test`. The first launch generates their passwords and repository signing keys in `.alchemy/local.env`. Use `PDS_A_PASSWORD` for Alice and `PDS_B_PASSWORD` for Bob.

The four Bun servers each own a SQLite file under `.alchemy/`. Keep those files and `.alchemy/local.env` to reopen the demo after a restart. The OAuth issuers hold sessions in memory, so sign in again after a PDS restarts.

The frontend uses port 13000. The PDSes, Relay, and AppView use 13001 through 13004, and the OAuth issuers use 13005 and 13006. If these ports are busy, set `STACK_PORT` to another base. SQLite filenames include the base port because repository identities and replay checkpoints are tied to their origins.

See the [frontend test instructions](../../apps/client/README.md#build-and-test) for the browser suite.
