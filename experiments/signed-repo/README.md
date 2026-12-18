# Verify a signed repository export

Write one text post with the official TypeScript `@atproto/repo` library. Export the repository with `effect-atproto`'s CAR v1 writer, then check it with the independent Rust `atproto-repo` crate. The fixture uses a test DID and an ephemeral secp256k1 key. The writer hands the verifier the public key in a separate file.

From the workspace root, use Bun 1.4.2 and Rust 1.97 or later.

```sh
bun install --frozen-lockfile
cd experiments/signed-repo
bun install --frozen-lockfile
bun run probe
```

The verifier prints the commit, tree, and record CIDs, then reads back the post. It also checks that a wrong key, a wrong DID, altered record bytes, and a missing record fail at the expected checks. The CAR files and fixture public keys are in `dist/`. The private keys stay in the writer process.

The [OKF spike notes](../../.docs/research/atproto/effect/signed-repo-export.md) explain what the independent check proves and how it informs the two-PDS demo.

## Kill the writer and replay after restart

From this directory on a system with `SIGKILL` support, run:

```sh
bun run probe:restart
```

The spike stages a second signed post in a fixture and kills the Bun writer after it updates the repository snapshot, before it saves the sync event. It tests separate writes, a single SQLite transaction, a retry after rollback, and a kill after the transaction commits. On restart, it verifies the saved CAR and replays the stored `#commit` frames into a separate repository to compare the two heads and the second post.

The command prints the results and leaves SQLite fixtures in `dist/restart-*`. See [the restart findings](../../.docs/research/atproto/effect/signed-repo-restart.md) for the cases and their limits.

## Run two competing writers on one PDS

```sh
bun run probe:concurrent
```

Two processes write for separate accounts against one SQLite database. The test waits for SQLite to report lock contention, kills the process holding the transaction, and lets the waiting process commit. The next round lets both writes commit. A fresh replay and a consumer resuming from its saved cursor must both reach the two persisted repository heads.

The command prints the global stream order and leaves the database in `dist/concurrent-*`. The [OKF findings](../../.docs/research/atproto/effect/concurrent-pds-restart.md) describe sequence allocation and recovery.
