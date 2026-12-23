# effect-atproto roadmap after 0.1.1

**Pick up [#32] first.** Aim to ship six public reads in 0.2.0. A developer should be able to resolve an account, inspect its repository, check its sync state and download a blob from a compatible personal data server (PDS). Then prove that the Relay and AppView can index a stock PDS alongside the two demo servers and recover after a restart.

Track progress in [#47](https://github.com/lloydrichards/effect-atproto/issues/47). The baseline is [0.1.1 at 8c876ee](https://github.com/lloydrichards/effect-atproto/pull/46) with a [successful publish job](https://github.com/lloydrichards/effect-atproto/actions/runs/50869803925).

## Issue order

| Order | Issue                               | Decision                                                                                                                                                           |
| ----- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0     | [#31] Launch                        | Closed after [#26] recorded the walkthrough and announcement draft.                                                                                                |
| 1     | [#32] Discovery and sync reads      | All six queries already pass the [generator assessment](research/atproto/sdks/effect-coverage.md). Bundle them, exercise real responses and document host support. |
| 2     | [#27] External replay and lifecycle | Prove the stock PDS path before expanding hosting. Use a disposable reference server to test several accounts without waiting for [#33].                           |
| 3     | [#28] OAuth sessions                | Start independently after discovery if there is capacity. Establish who owns refresh and request replay before authenticated uploads.                              |
| 4     | [#29] Batches and media             | Split local batch staging from authenticated uploads. The former can start earlier. [#32] owns the only `Sync.getBlob` implementation.                             |
| 5     | [#30] External generation           | Try a small external consumer alongside the client work. Finish full profile and post generation after the blob schema lands.                                      |
| 6     | [#33] Multi-account hosting         | Reuse the tested write transaction and replay model. Keep storage migration off the SDK release path.                                                              |

## First stack · Public reads

Open **A1 against main**, then stack A2 on A1, A3 on A2, A4 on A3 and A4.1 on A4. The first three regenerate the same [descriptor module](../packages/atproto/src/internal/RepoLexicons.ts). Retarget each PR to main once its parent merges. Include the pinned structural Lexicons, public exports, examples, tests and changeset with each API change.

| PR   | Proposed title                                 | Evidence for review                                                                                                                                                                                                                       |
| ---- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1   | Share handle lookup and repository description | Add `Identity.resolveHandle` and `Repo.describeRepo`. Replace the handwritten lookup in the browser and PDS. Exercise missing handles and a conflicting DID document. Only `Identity.Resolver` verifies both directions.                  |
| A2   | Read repository heads, status and pages        | Add `Sync.getLatestCommit`, `getRepoStatus` and `listRepos`. Match the head and revision to a known snapshot, cover inactive accounts and pass an opaque cursor unchanged to page two.                                                    |
| A3   | Stream public blobs within the caller's scope  | Add `Sync.getBlob`. Fetch a seeded raw CID, check the returned bytes and media type, test missing blobs and prove interruption releases the connection. Use the reference client to seed media so this can ship before uploads.           |
| A4   | Verify discovery against the reference PDS     | Extend the [two-way matrix](../test/reference-pds/README.md#verify-discovery-and-sync) and run it in a separate CI job with native SQLite enabled. Record which calls work on each host and how unsupported calls fail. Close [#32] here. |
| A4.1 | Publish portable query declarations            | Emit declarations for all six queries and a blob download from the packed SDK, then compile a downstream consumer against those declarations.                                                                                             |
| A5   | Review the Changesets release                  | Review the generated version, changelog and lockfile after A4.1. Follow the [release checklist](../.changeset/README.md) and smoke-test a clean install of the published version.                                                         |

**Identifier syntax belongs to [Syntax](../packages/atproto/src/Syntax.ts).** Generated descriptors and the identity resolver both use `Syntax.Did` and `Syntax.Handle`. During beta, move callers to the owning module when a public API changes.

**Release criterion.** A clean consumer using only Effect and the SDK can run the discovery example against the reference server. All six methods have wire tests. The demo only needs to serve the routes it advertises. The [CI interop job](../.github/workflows/ci.yml) runs `bun run test:interop` on pull requests and pushes to main. It exercises all six reads using the [guide examples](../test/reference-pds/README.md#verify-discovery-and-sync) from the packed SDK.

## Second stack · Index a stock PDS

Keep [#27] as the parent. Plan one PR for each linked issue. B1 can start from main during the first stack. B3 uses A1 and A2. Blob downloads and OAuth can ship independently of replay. Merge each tested step before branching the next.

| PR                                                              | Proposed child issue                                 | Acceptance test                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [B1](https://github.com/lloydrichards/effect-atproto/issues/48) | Specify replay at the saved cursor                   | Test inclusive and exclusive providers, identical and conflicting duplicates, expired and future cursors, a paused consumer and interruption. Preserve the local Relay's strict replay check.                                                                                                 |
| [B2](https://github.com/lloydrichards/effect-atproto/issues/49) | Separate provider progress from account heads        | After B1, migrate the [Relay store](../apps/relay/src/Store.ts) and [source configuration](../apps/relay/src/index.ts). Replay two interleaved DIDs on one host. Keep a cursor per provider and endpoint, a head per DID and a separate downstream sequence. Restart from existing demo data. |
| [B3](https://github.com/lloydrichards/effect-atproto/issues/50) | Refresh identities across key rotation and migration | Re-resolve the account after an identity event. Accept verified changes of key or host and reject updates from the former host after migration.                                                                                                                                               |
| [B4](https://github.com/lloydrichards/effect-atproto/issues/51) | Reconcile sync resets and expired cursors            | Recover from a verified snapshot and include writes arriving during recovery. A bad proof leaves progress unchanged while a second host advances.                                                                                                                                             |
| [B5](https://github.com/lloydrichards/effect-atproto/issues/52) | Apply account status through the AppView             | Carry lifecycle events through the shared stream. Hide inactive accounts and restore content only after reconciliation. Restart on a non-commit event and detect a replaced log. Persist projection changes and the checkpoint together.                                                      |
| [B6](https://github.com/lloydrichards/effect-atproto/issues/53) | Prove mixed-server replay end to end                 | Index a rich post from a stock PDS alongside both demo servers. Disconnect, edit, delete and restart. Compare the timeline and heads with a clean rebuild. Compare replay behavior with Indigo or Tap.                                                                                        |

The [SDK decodes all five message types](../packages/atproto/src/Sync.ts). The Relay consumes identity hints and publishes verified commits, account status and signed head confirmations through the [demo contract](../packages/domain/src/RepoStream.ts). The [AppView checkpoint](../apps/appview/src/AppView.ts) identifies a replayed event by sequence and commit CID or complete lifecycle payload. An `#info` message has no sequence.

The [mixed-server replay probe](research/atproto/two-pds-proof-of-concept.md#mixed-server-replay) supports deferring a public `Sync.follow`. The Relay accepts two upstream replay behaviors. The AppView requires an exact match and commits progress with the index. Keep these policies in the applications. Public federation remains outside this milestone.

## Later PRs and dependencies

- **[#28]** Implement the [session contract](research/atproto/effect/oauth-client-api-design.md) around the official clients → test refresh ownership, lost acknowledgements and sign-out across restart → add typed proxy and labeler routing with browser and Node examples. Keep credentials bound to the verified PDS and OAuth dependencies optional.
- **[#29]** The [stock PDS probe](../test/reference-pds/README.md#check-repository-sync) already exercises `Repo.applyWrites`. Stage one local batch as one signed commit and event → expose the protected PDS handler and prove rollback on a stale swap or failed operation. Separately, add the blob schema and `Repo.uploadBlob` → use [#28] for replayable bodies and refuse unsafe retries → verify upload, download, size and MIME limits, cancellation and temporary file cleanup.
- **[#30]** Generate a custom collection using public imports in a clean project → add profile and post support with precise unsupported-field diagnostics → measure browser size, install graph and declarations. The [pack test](../packages/atproto/scripts/check-package.sh) now compiles generated definitions with public SDK subpaths in a clean consumer. Keep generation deterministic and offline before proposing a tooling package. Keep one runtime.
- **[#33]** Adapt the [concurrent restart experiment](research/atproto/effect/concurrent-pds-restart.md) to durable blocks → isolate keys, grants and records for two accounts → crash mixed batches on either side of commit. Verify both heads, blocks and the host sequence together. Measure memory above the current 16 MiB recovery limit and exercise deletion, backup and restore.

Run the [workspace checks](agents/testing.md#checks) for each stack. For SDK changes include `bun run test`, for generated artifacts run `bun run --cwd packages/atproto pack:check`, and for wire changes run `bun run test:interop`. The browser [OAuth probe](https://github.com/lloydrichards/effect-atproto/blob/8315f179cf3ceebe5e1a5cc15080b10e6ab4bbe8/experiments/oauth-reference/README.md#run) is archived.

[#26]: https://github.com/lloydrichards/effect-atproto/issues/26
[#27]: https://github.com/lloydrichards/effect-atproto/issues/27
[#28]: https://github.com/lloydrichards/effect-atproto/issues/28
[#29]: https://github.com/lloydrichards/effect-atproto/issues/29
[#30]: https://github.com/lloydrichards/effect-atproto/issues/30
[#31]: https://github.com/lloydrichards/effect-atproto/issues/31
[#32]: https://github.com/lloydrichards/effect-atproto/issues/32
[#33]: https://github.com/lloydrichards/effect-atproto/issues/33
