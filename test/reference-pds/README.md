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

## Check the OAuth session lifecycle

Run the [Node example](oauth.test.ts) with the stock PDS, a disposable SQLite database and Chromium. From the workspace root, install the dependencies and build the SDK as above, then run the following commands.

```sh
bun run --cwd packages/effect-atproto build
bun run --cwd apps/client playwright install chromium
bun run --cwd test/reference-pds probe:oauth
```

The [Node Layer](../../packages/oauth/src/NodeOAuth.ts) from `effect-atproto/oauth/node` uses `NodeOAuthClient` 0.7.0 with `@atproto/oauth-client` 0.12.0. Its Layer provides `Sessions` from `effect-atproto/oauth` and creates one owner per authorization. The example starts with a handle and uses the browser to sign in and grant the `atproto` scope. The app receives an opaque ID and a bound XRPC client. The official client manages DPoP proofs and coordinates refresh. Its only session store writes the grant, proof key and account binding to SQLite.

```ts
const sessions = yield * Sessions;
const url =
  yield *
  sessions.beginLogin({
    account: handle,
    scopes: ["atproto"],
    binding,
    continuation: "compose",
  });
// Open the URL and pass the original callback parameters.
const { sessionId } = yield * sessions.completeLogin(params, { binding });
const account = yield * sessions.restore(sessionId);
const profile = yield * account.client.query(getSession, {});
const cleanup = yield * sessions.signOut(sessionId);
```

The test expires the local copy of the access token and holds a successful refresh response after the issuer rotates the grant. The issuer runs on its own clock. The transport records the refresh token solely to check rotation and the token submitted for revocation. Test output excludes credentials.

| Case                      | Assertion                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Same DID, separate grants | Two callbacks finish in reverse order. Signing out of one leaves the other usable.                                                                     |
| Wrong refresh subject     | A different valid DID in the raw reply requires a new login. The replacement never reaches storage or the PDS.                                         |
| Shared refresh            | Interrupting the first reader leaves two other readers able to use one committed replacement. A fresh Node process successfully authenticates with it. |
| Late response             | Sign-out removes the grant before the response arrives. Only revocation can use the late replacement.                                                  |
| Cleanup timeout           | A replacement arriving after the deadline cannot reopen the session. Cleanup remains unconfirmed.                                                      |
| Lost refresh response     | A fresh process sees the outstanding claim and refuses to send the previous credentials.                                                               |
| Lost revocation response  | Local sign-out survives restart even when the issuer's acknowledgement never reaches the client.                                                       |

The test also drops local save and close acknowledgements, validates the resulting rows by reading them back, and corrupts copies of the stored DID, issuer, audience and scope. [Restart checks](oauth-restart.test.ts) launch a new Node process against the same database file.

The [fixture](oauth.ts) supplies the SQLite store and restricts HTTP to its two loopback origins. It completes login with a fresh Layer using the saved attempt and the original binding. The disposable database holds plaintext credentials until teardown. Deployed applications must protect their store and bind callbacks to the initiating web session. The probe uses `--preserve-symlinks` so the locally linked SDK uses the consumer’s Effect instance for redacted values.

## Verify discovery and sync

Run the [CI interop job](../../.github/workflows/ci.yml) locally from the workspace root with npm, Bun and loopback access. Use Node 24 (24.22.1 or later) or Node 26. Allow install scripts for the reference PDS and repeat the npm install after switching Node versions to rebuild the native SQLite bindings.

```sh
bun install --frozen-lockfile
npm ci --prefix test/reference-pds
bun run --cwd apps/client playwright install chromium
bun run test:interop
```

The job checks the [offline fixtures](../interop/README.md), type-checks the sync and OAuth probes, runs the [OAuth cases](#check-the-oauth-session-lifecycle) and packs the SDK. It installs the tarball and Effect in a temporary directory without the optional repository backend. The [package check](../../packages/effect-atproto/scripts/check-package.sh) extracts the examples below from the packed guide. A separate Node process runs them against the same disposable PDS as the [sync probe](sync-probe.ts). It receives the origin, handle, both account DIDs and blob CID. All six reads are anonymous.

The packed client requests one repository per page and checks that the active account precedes the deactivated account. It also rejects the blob headers before writing any bytes, then downloads the same blob with a matching type and size.

A separate build project installs the packed SDK, Effect and its Node platform adapter. It runs the [generator example](../../packages/effect-atproto/GUIDE.md#generate-a-collection) on a copy of [Statusphere’s local Lexicon](../../examples/statusphere/lexicons/status.json). The clean runtime project compiles the generated module with only Effect and the packed SDK, decodes a status with its record schema and constructs typed repository operations. The fixture passes a disposable access token over stdin for one write. Both `getRecord` and `listRecords` must return the submitted record with the receipt’s URI and CID. This tests the custom collection independently of browser OAuth.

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

## Compare generated Lexicon schemas

`bun run test:interop` also runs the [schema probe](schema-probe.mjs). The package check stages the same local [fixture documents](../../packages/core/test/fixtures/lexicons) and [Statusphere record](../../examples/statusphere/lexicons/status.json) for both generators. It compiles the Effect output in the clean client. A sibling project uses the locked `@atproto/lex` CLI and dependencies from this fixture. The official packages stay outside the client.

The probe uses strict `safeParse` so defaults apply and blob constraints are checked. For each accepted input, it checks the decoded values and re-encodes the Effect result. The official side uses native CIDs and bytes, so the probe converts expected JSON with `jsonToLex` before comparing it. This avoids treating optional base64 padding as a difference. The package check also verifies that two unsupported defaults on the Statusphere record report the first field, `main.record.status`.

Two cases have separate expectations.

- Effect binds declared query parameters and drops extra URL fields. The official parser retains an additional string parameter.
- Effect rejects `2026-02-29T00:00:00Z`. The reference accepts it, although 2026 is not a leap year under [RFC 3339 §5.7](https://www.rfc-editor.org/rfc/rfc3339.html#section-5.7).

Review both expectations when updating the [reference lockfile](package-lock.json). A change to either result fails the probe.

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
