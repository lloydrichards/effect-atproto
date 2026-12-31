# Statusphere with Effect UI

Publish a one-emoji status to your personal data server (PDS). This example uses the local `effect-atproto` workspace and requests up to ten recent records directly from your PDS.

## Run the app

From the repository root, run the following with Bun 1.5.0 and Node.js 24 or later.

```sh
bun install --frozen-lockfile
bun run --cwd examples/statusphere dev
```

Open [Statusphere](http://127.0.0.1:5174/) or the local URL for your forwarded port. The OAuth client switches `localhost` to `127.0.0.1` and keeps the browser’s port. Enter your handle without `@`. If you complete sign-in without granting permission to create records in `dev.lloydrichards.statusphere.status`, you can still read your history. Choose **Allow posting** to grant permission later.

**Picking an emoji publishes immediately.** Each click creates a public record with a new TID. Pick two different emoji, reload the page and check that the newer one appears above the earlier one. Sign out and reload again to check that the sign-in form returns. Signing out leaves published records in place.

## Follow a page load

1. [index.html](index.html) starts the Effect returned by `launch` in [main.ts](main.ts). `BrowserHost.mount` mounts the `App` component. Its `init` sets the initial model and runs `Action.Restore`.
2. [Browser.ts](Browser.ts) configures `effect-atproto/oauth/browser` and handles navigation and browser history. The SDK supplies `Sessions` and `BrowserSession` for the tab binding, callback parameters and selected grant. The official OAuth client keeps credentials and proof keys in IndexedDB. The example keeps a single selected grant reference and its verified account metadata in local storage.
3. [Account.ts](Account.ts) calls `beginLogin` with a tab binding and opens the returned URL. On return, `completeLogin` checks the attempt and returns a session ID. The browser adapter checks the raw subject on exchange and refresh. Signing out clears the local selection. The browser SDK cannot confirm remote revocation.
4. `restore` returns a bound account. The command provides it as `CurrentAccount` for one operation. In [Status.ts](Status.ts), `syncStatuses` checks the granted scopes and reads public history with the ordinary XRPC client. The `Loaded` handler in [main.ts](main.ts) updates the model so the view can show the latest status and enable the picker if permitted.

## Follow a click

```text
PickedStatus → Publish → createRecord → listRecords → Loaded
```

The picker emits `Message.PickedStatus`. The component checks the DID and posting permission before issuing `Action.Publish`. The account command restores the selected session, then `syncStatuses` checks permission again before writing. Only the write uses the OAuth client bound to that account's PDS.

The public read requests up to ten entries. `decodeEntry` checks each one separately so an invalid record cannot hide the rest of the page. The app drops invalid entries and entries for a different DID without requesting replacements.

After writing, `syncStatuses` looks for the receipt’s URI and CID among the valid entries. This identifies the exact record even if another status arrived first or you picked the same emoji twice. A successful HTTP response can still contain an older view of your history.

| What happened                                                                                | What to do                                                                                            |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| The session could not be restored or posting permission changed. No write was sent.          | Reload or sign in again for a session problem. Choose **Allow posting** if you have read-only access. |
| The PDS acknowledged the write, but the read failed or the receipt is missing from the page. | Follow “Posted. Reload to refresh your history.” Reload runs `Restore` without repeating the write.   |
| The write returned no usable receipt.                                                        | Check your history before trying again. The PDS may already have created the record.                  |

`HistoryUnavailable` carries a `posted` flag so `Account.ts` can distinguish a failed initial read from a refresh after an acknowledged write.

## Change the picker or the record

To add a choice, edit `presets` in [main.ts](main.ts). The [source Lexicon](lexicons/status.json) accepts one grapheme up to 32 UTF-8 bytes. Both 😊 and 👩🏽‍💻 fit. Two adjacent emoji do not. The picker offers emoji, but the schema also accepts a single letter.

If you change the Lexicon, regenerate [Lexicons.ts](Lexicons.ts) from the repository root. `Repo.endpoints(Status)` in [Status.ts](Status.ts) uses that generated definition for reads and writes.

```sh
bun run --cwd examples/statusphere lexicon:generate
```

[Generate.ts](Generate.ts) uses `effect-atproto/lexicon-generator`. It pipes `readDirectory("lexicons")` into `Effect.flatMap(LexiconGenerator.generate)` and provides Bun's platform services. The script formats a temporary file before writing the module. Add `--check` to compare it with the checked-in file without replacing it.

For a project outside this checkout, use [the SDK generator example](../../packages/effect-atproto/GUIDE.md#generate-a-collection) with the same JSON file. The [reference PDS test](../../test/reference-pds/README.md#verify-discovery-and-sync) compiles that example in a clean install and verifies a write and both record reads.

## Check the behavior without posting

After building the SDK with the dev command above, run the [integration tests](test/Status.test.ts) from the repository root. They use controlled OAuth and HTTP responses to exercise read-only access, session and permission changes, invalid entries and recovery after a failed or stale refresh. The recovery test mounts `App` with Effect UI’s `TestHost`, picks a status and mounts a fresh page to check that `Restore` reads the post without creating another one.

```sh
bun run --cwd examples/statusphere test:integration
```

The [stock PDS test](../../test/reference-pds/README.md#check-the-oauth-session-lifecycle) runs this example’s `syncStatuses` with the Node OAuth adapter. It signs in through Chromium, posts twice, restores history and signs out. All writes stay on the disposable PDS.

## Optional extension for a shared timeline

For a feed across accounts, use [Tap](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/tap) with the status collection as both the signal and filter. The official [SimpleIndexer](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/tap/src/simple-indexer.ts) acknowledges events after the handler succeeds. In one SQLite transaction, deduplicate the event ID for that Tap database and upsert or delete the status by AT URI. Return only after commit so a failed transaction can be retried. This needs no new Effect adapter.
