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

From the workspace root, build the Effect package and run the sync probe against the same disposable reference PDS. It needs Node 26 and loopback TCP access.

```sh
bun run --cwd packages/atproto build
npm ci --prefix experiments/oauth-reference
npm run --prefix experiments/oauth-reference probe:sync
```

The probe publishes one test record, reads the stock PDS's identity, account, sync, and commit events through generated `Sync.subscribeRepos`, and fetches a full snapshot through `Sync.getRepo`. It checks the commit and record CIDs from the stream against the CARs and verifies the revision and stored record in the snapshot.
