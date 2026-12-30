# SDK interoperability with the reference PDS

## Check repository sync

From the workspace root, build the Effect package and run the sync probe against a disposable reference PDS. Use Node 24.22.1 or Node 26 with loopback TCP access.

```sh
bun run --cwd packages/core build
npm ci --prefix test/reference-pds
npm run --prefix test/reference-pds probe:sync
```

The probe publishes a post with a language tag. It resolves the fixture handle with `Identity.resolveHandleQuery`, then checks the account, DID document and collection returned by `Repo.describeRepo`. It reads the stock PDS's identity, account, sync, and commit events through generated `Sync.subscribeRepos`, and fetches a full snapshot through `Sync.getRepo`. It checks the commit and record CIDs from the stream against the CARs and verifies the revision and stored record in the snapshot.

The probe compares `Sync.getLatestCommit` with the snapshot head and checks the active revision through `Sync.getRepoStatus`. It creates and deactivates a second account, then checks its inactive status and the `RepoDeactivated` response to a public commit read. It follows the `Sync.listRepos` cursor across two one-account pages.

The probe reads the same record with `Repo.endpoints`, moves it to a new key with a delete and create in one `Repo.applyWrites` batch, then checks the ordered result tags and retained fields.

The probe streams three bytes through `Repo.uploadBlob` and checks the raw CID, MIME type and size. A batch edits a post and publishes a file reference. Wrong MIME or size metadata rolls back the post edit and leaves the head unchanged. A valid batch returns ordered update and create results, clears the temporary file and makes the bytes downloadable. Reusing the old head fails with `InvalidSwap`.

Anonymous `Sync.getBlob` reads return `BlobNotFound` before publication and after deleting the last reference. The probe checks cleanup on publication. Expiration of abandoned uploads depends on the PDS storage policy.

## Verify discovery and sync

Run the [CI interop job](../../.github/workflows/ci.yml) locally from the workspace root with npm, Bun and loopback access. Use Node 24 (24.22.1 or later) or Node 26. Allow install scripts for the reference PDS and repeat the npm install after switching Node versions to rebuild the native SQLite bindings.

```sh
bun install --frozen-lockfile
npm ci --prefix test/reference-pds
bun run test:interop
```

The job checks the [offline fixtures](../interop/README.md), type-checks the sync probe and packs the SDK. It installs the tarball and Effect in a temporary directory without the optional repository backend. The [package check](../../packages/effect-atproto/scripts/check-package.sh) extracts the examples below from the packed guide. A separate Node process runs them against the same disposable PDS as the [sync probe](sync-probe.ts). It receives the origin, handle, both account DIDs and blob CID. All six reads are anonymous.

The packed client requests one repository per page and checks that the active account precedes the deactivated account. It also rejects the blob headers before writing any bytes, then downloads the same blob with a matching type and size.

| Guide example                                                                                      | Query                         | Stock PDS 0.7.3                                        | Demo PDS with OAuth            |
| -------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------ | ------------------------------ |
| [describe](../../packages/effect-atproto/GUIDE.md#look-up-a-handle-and-describe-a-repository)      | `Identity.resolveHandleQuery` | Returns the account DID                                | Resolves its configured handle |
| [describe](../../packages/effect-atproto/GUIDE.md#look-up-a-handle-and-describe-a-repository)      | `Repo.describeRepo`           | Returns the DID document and collections               | 404                            |
| [inspect](../../packages/effect-atproto/GUIDE.md#inspect-repository-heads-and-hosting-status)      | `Sync.getRepoStatus`          | Reports active and deactivated accounts                | Reports its account as active  |
| [inspect](../../packages/effect-atproto/GUIDE.md#inspect-repository-heads-and-hosting-status)      | `Sync.getLatestCommit`        | Matches the snapshot head or returns `RepoDeactivated` | 404                            |
| [readTwoPages](../../packages/effect-atproto/GUIDE.md#inspect-repository-heads-and-hosting-status) | `Sync.listRepos`              | Lists both accounts, including the inactive one        | 404                            |
| [downloadBlob](../../packages/effect-atproto/GUIDE.md#stream-a-public-blob)                        | `Sync.getBlob`                | Returns the referenced bytes or `BlobNotFound`         | 404                            |

The [browser suite](../../apps/client/test/TwoPds.test.ts) exercises handle lookup on the OAuth-enabled PDS. The [reverse probe](lex-probe.mjs) starts the demo with a write token and checks the active account, a `RepoNotFound` error for another DID and empty HTTP 404 responses from the five unsupported routes. The demo [Relay](../../apps/relay/src/Relay.ts) and [AppView](../../apps/appview/src/AppView.ts) expose none of these queries.

An empty 404 gives the SDK an `XrpcResponseError` with reason `error-envelope`. A supported route can return an `XrpcRemoteError` with a declared code such as `HandleNotFound` or `BlobNotFound`. Check the error before treating a resource as missing.

## Verify both directions for 0.1

The [same job](#verify-discovery-and-sync) runs the original record and snapshot checks and the AppView integration test with locally signed rich posts. It needs no external account, remote PDS or browser.

| Caller                                                         | Server               | Evidence                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Effect 4.2.1 with the workspace SDK and `@atproto/repo` 0.13.0 | `@atproto/pds` 0.7.3 | Create and read through bound descriptors. Compare the response commit CID and revision, operation path, record CID and snapshot content. Move the post with `applyWrites`, page two records, edit without dropping `langs` or an unknown object, then delete. Check declared `InvalidSwap` and `RecordNotFound` errors. |
| `@atproto/lex` 0.8.5 using its own built-in repo descriptors   | Effect PDS on Bun    | Exercise all five operations, two one-item pages, a conflicting write and a missing record. Verify a signed CAR independently with `@atproto/repo` 0.13.0 and the public key generated with `@atproto/crypto` 0.5.9. Confirm the demo writer rejects unknown fields with `InvalidRequest`.                               |

The probe uses a changed body for stale writes. The stock PDS accepts a byte-identical put as a no-op before it checks the swap. Check the [upstream implementation](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src/api/com/atproto/repo/putRecord.ts) when updating the pin.

### Mixed-server replay

The interop job runs the [mixed replay probe](../../apps/appview/test/mixed-replay.ts) against a disposable stock PDS and two demo PDS instances. After installing the dependencies above, run just this probe from the workspace root with the following commands.

```sh
bun run --cwd packages/core build
bun run --cwd test/reference-pds probe:mixed
```

Node starts the stock PDS. It passes the temporary session and the public signing key from the local PLC fixture to Bun over stdin. The probe reads back a stock post with a language and link facet and checks that all three accounts appear in the AppView.

With both consumers offline, the probe edits and deletes stock posts and adds a demo post. It checks the first event each writer returns at its saved cursor, then restarts the Relay and AppView on the existing databases. A [clean rebuild](../../.docs/research/atproto/two-pds-proof-of-concept.md#mixed-server-replay) must produce identical timeline rows, verified heads and provider cursors.

The [Relay tests](../../apps/relay/test) cover rotation, migration, resets and expired cursors. The [AppView tests](../../apps/appview/test/AppView.test.ts) cover account visibility, hidden edits and replay at the saved event.
