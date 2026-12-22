# OAuth against the reference PDS

This experiment runs a real OAuth login through the published Bluesky PDS. It creates a disposable `alice.test` account, signs in and approves access in headless Chromium, refreshes through the issuer's token endpoint, and revokes the resulting authorization. It also sends authenticated requests to the stock PDS and a small Effect handler protected by the official `OAuthVerifier`.

## Run

Use Node 26, npm, and Chromium on Linux. The probe needs permission to bind local TCP ports and launch Chromium. It defaults to `/usr/bin/chromium`. Set `CHROMIUM_PATH` if your executable is elsewhere.

From this directory:

```sh
npm ci
npm run probe
```

The PDS, browser callback, and test PLC directory use loopback. Each case creates a fresh disposable PDS account and temporary SQLite files, which the probe removes on exit.

The client uses public loopback OAuth metadata and the `atproto` scope. The probe advances only the client's expiry check so the real issuer can rotate the tokens immediately. It holds the successful refresh response to control when the client receives it.

- In the first case, the refresh survives interruption of the initiating read. The remaining callers read with the committed replacement, then sign-out revokes it.
- In the second case, sign-out closes the session before the refresh response is released. It receives the replacement within the cleanup budget, revokes it, and checks for HTTP 401 using the new access token.
- In the third case, sign-out runs out of cleanup time while the response is held. It reports unconfirmed cleanup, discards the late credentials from the closed session, and verifies that the new access token still works on the PDS.

All three cases reopen SQLite with a fresh client and check that the session stays closed and no further revocation is attempted.

The adoption notes are in the [reference OAuth experiment](../../.docs/research/atproto/effect/oauth-reference-spike.md).

## Check repository sync

From the workspace root, build the Effect package and run the sync probe against the same disposable reference PDS. Use Node 24.22.1 or Node 26 with loopback TCP access.

```sh
bun run --cwd packages/atproto build
npm ci --prefix experiments/oauth-reference
npm run --prefix experiments/oauth-reference probe:sync
```

The probe publishes a post with a language tag. It resolves the fixture handle with `Identity.resolveHandle`, then checks the account, DID document and collection returned by `Repo.describeRepo`. It reads the stock PDS's identity, account, sync, and commit events through generated `Sync.subscribeRepos`, and fetches a full snapshot through `Sync.getRepo`. It checks the commit and record CIDs from the stream against the CARs and verifies the revision and stored record in the snapshot.

The probe compares `Sync.getLatestCommit` with the snapshot head and checks the active revision through `Sync.getRepoStatus`. It creates and deactivates a second account, then checks its inactive status and the `RepoDeactivated` response to a public commit read. It follows the `Sync.listRepos` cursor across two one-account pages.

The probe reads the same record with `Repo.collection`, moves it to a new key with a delete and create in one `Repo.applyWrites` batch, then checks the ordered result tags and retained fields.

The official `@atproto/lex` client uploads three bytes. Before any record references the blob, an anonymous `Sync.getBlob` query returns `BlobNotFound`. Once the client publishes the reference, the probe checks the same raw CID, response type, length and bytes without credentials. The SDK's loopback HTTP test checks that interrupting a reader releases the server stream.

## Verify discovery and sync

Run the [CI interop job](../../.github/workflows/ci.yml) locally from the workspace root with npm, Bun and loopback access. Use Node 24 (24.22.1 or later) or Node 26. Allow install scripts for the reference PDS and repeat the npm install after switching Node versions to rebuild the native SQLite bindings.

```sh
bun install --frozen-lockfile
npm ci --prefix experiments/oauth-reference
bun run test:interop
```

The job checks the [offline fixtures](../interop/README.md), type-checks the sync probe and packs the SDK. It installs the tarball and Effect in a temporary directory without the optional repository backend. The [package check](../../packages/atproto/scripts/check-package.sh) extracts the examples below from the packed guide. A separate Node process runs them against the same disposable PDS as the [sync probe](sync-probe.ts). It receives the origin, handle, both account DIDs and blob CID. All six reads are anonymous.

The packed client requests one repository per page and checks that the active account precedes the deactivated account. It also rejects the blob headers before writing any bytes, then downloads the same blob with a matching type and size.

| Guide example                                                                               | Query                    | Stock PDS 0.7.2                                        | Demo PDS with OAuth            |
| ------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------ | ------------------------------ |
| [describe](../../packages/atproto/GUIDE.md#look-up-a-handle-and-describe-a-repository)      | `Identity.resolveHandle` | Returns the account DID                                | Resolves its configured handle |
| [describe](../../packages/atproto/GUIDE.md#look-up-a-handle-and-describe-a-repository)      | `Repo.describeRepo`      | Returns the DID document and collections               | 404                            |
| [inspect](../../packages/atproto/GUIDE.md#inspect-repository-heads-and-hosting-status)      | `Sync.getRepoStatus`     | Reports active and deactivated accounts                | Reports its account as active  |
| [inspect](../../packages/atproto/GUIDE.md#inspect-repository-heads-and-hosting-status)      | `Sync.getLatestCommit`   | Matches the snapshot head or returns `RepoDeactivated` | 404                            |
| [readTwoPages](../../packages/atproto/GUIDE.md#inspect-repository-heads-and-hosting-status) | `Sync.listRepos`         | Lists both accounts, including the inactive one        | 404                            |
| [downloadBlob](../../packages/atproto/GUIDE.md#stream-a-public-blob)                        | `Sync.getBlob`           | Returns the referenced bytes or `BlobNotFound`         | 404                            |

The [browser suite](../../apps/client/test/TwoPds.test.ts) exercises handle lookup on the OAuth-enabled PDS. The [reverse probe](lex-probe.mjs) starts the demo with a write token and checks the active account, a `RepoNotFound` error for another DID and empty HTTP 404 responses from the five unsupported routes. The demo [Relay](../../apps/relay/src/Relay.ts) and [AppView](../../apps/appview/src/AppView.ts) expose none of these queries.

An empty 404 gives the SDK an `XrpcResponseError` with reason `error-envelope`. A supported route can return an `XrpcRemoteError` with a declared code such as `HandleNotFound` or `BlobNotFound`. Check the error before treating a resource as missing.

## Verify both directions for 0.1

The [same job](#verify-discovery-and-sync) runs the original record and snapshot checks and the AppView integration test with locally signed rich posts. It needs no external account, remote PDS or browser.

| Caller                                                         | Server               | Evidence                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Effect 4.2.0 with the workspace SDK and `@atproto/repo` 0.12.2 | `@atproto/pds` 0.7.2 | Create and read through bound descriptors. Compare the response commit CID and revision, operation path, record CID and snapshot content. Move the post with `applyWrites`, page two records, edit without dropping `langs` or an unknown object, then delete. Check declared `InvalidSwap` and `RecordNotFound` errors. |
| `@atproto/lex` 0.8.4 using its own built-in repo descriptors   | Effect PDS on Bun    | Exercise all five operations, two one-item pages, a conflicting write and a missing record. Verify a signed CAR independently with `@atproto/repo` 0.13.0 and the public key generated with `@atproto/crypto` 0.5.9. Confirm the demo writer rejects unknown fields with `InvalidRequest`.                               |

The probe uses a changed body for stale writes. The stock PDS accepts a byte-identical put as a no-op before it checks the swap. Check the [upstream implementation](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src/api/com/atproto/repo/putRecord.ts) when updating the pin.

### Mixed-server replay

The interop job runs the [mixed replay probe](../../apps/appview/test/mixed-replay.ts) against a disposable stock PDS and two demo PDS instances. After installing the dependencies above, run just this probe from the workspace root with the following commands.

```sh
bun run --cwd packages/atproto build
bun run --cwd experiments/oauth-reference probe:mixed
```

Node starts the stock PDS. It passes the temporary session and the public signing key from the local PLC fixture to Bun over stdin. The probe reads back a stock post with a language and link facet and checks that all three accounts appear in the AppView.

With both consumers offline, the probe edits and deletes stock posts and adds a demo post. It checks the first event each writer returns at its saved cursor, then restarts the Relay and AppView on the existing databases. A [clean rebuild](../../.docs/research/atproto/two-pds-proof-of-concept.md#mixed-server-replay) must produce identical timeline rows, verified heads and provider cursors.

The [Relay tests](../../apps/relay/test) cover rotation, migration, resets and expired cursors. The [AppView tests](../../apps/appview/test/AppView.test.ts) cover account visibility, hidden edits and replay at the saved event. Browser OAuth refresh and revocation use the separate `npm run probe` described above.
