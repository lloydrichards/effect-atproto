# Statusphere with Effect UI

Publish a one-emoji status to your personal data server (PDS). This example uses the local `@effect-atproto/core` workspace and requests up to ten recent records directly from your PDS.

## Run the app

From the repository root, run the following with Bun 1.5.0 and Node.js 24 or later.

```sh
bun install --frozen-lockfile
bun run --cwd examples/statusphere dev
```

Open [Statusphere](http://127.0.0.1:5174/) or the local URL for your forwarded port. The OAuth client switches `localhost` to `127.0.0.1` and keeps the browser’s port. Enter your handle without `@`. If you decline permission to create records in `dev.lloydrichards.statusphere.status`, you can still read your history. Choose **Allow posting** to grant permission later.

**Picking an emoji publishes immediately.** Each click creates a public record with a new TID. Pick two different emoji, reload the page and check that the newer one appears above the earlier one. Sign out and reload again to check that the sign-in form returns. Signing out leaves published records in place.

## Follow a page load

1. [index.html](index.html) starts the Effect returned by `launch` in [main.ts](main.ts). `BrowserHost.mount` mounts the `App` component. Its `init` sets the initial model and runs `Action.Restore`.
2. In [Account.ts](Account.ts), `BrowserOAuth.layer` creates one browser OAuth client and registers its disposal with `Effect.acquireRelease`. `Account.layer` uses that client to run the account commands. The client handles redirects, DPoP proofs, token refresh and revocation. It stores sessions in IndexedDB and the selected DID in local storage.
3. `restore` returns `Message.SignedOut` if there's no session. Enter your handle to issue `Action.SignIn`. Enter credentials only on your provider's page. When you return, the app starts again and the OAuth client processes the redirect.
4. With a session, `load` binds `CurrentAccount` for this operation using `XrpcClient.fromOAuthSession`. In [Status.ts](Status.ts), `syncStatuses` checks the granted scopes and reads public history with the ordinary XRPC client. The `Loaded` handler in [main.ts](main.ts) updates the model so the view can show the latest status and enable the picker if permitted.

## Follow a click

```text
PickedStatus → Publish → createRecord → listRecords → Loaded
```

The picker emits `Message.PickedStatus`. The component checks the DID and posting permission before issuing `Action.Publish`. The account command restores the selected session, then `syncStatuses` checks permission again before writing. Only the write uses the OAuth client bound to that account's PDS.

The public read requests up to ten entries. `decodeEntry` checks each one separately so an invalid record cannot hide the rest of the page. The app drops invalid entries and entries for a different DID without requesting replacements.

If the write succeeds but the read fails, `HistoryReadFailed` records that the PDS accepted the post. The page says “Posted. Reload to refresh your history.” Reloading runs `Restore` and reads history without repeating the write. If the write itself is unconfirmed, check your history before posting again.

## Change the picker or the record

To add a choice, edit `presets` in [main.ts](main.ts). The [source Lexicon](lexicons/status.json) accepts one grapheme up to 32 UTF-8 bytes. Both 😊 and 👩🏽‍💻 fit. Two adjacent emoji do not. The picker offers emoji, but the schema also accepts a single letter.

If you change the Lexicon, regenerate [Lexicons.ts](Lexicons.ts) from the repository root. `Repo.endpoints(Status)` in [Status.ts](Status.ts) uses that generated definition for reads and writes.

```sh
bun run --cwd examples/statusphere lexicon:generate
```

## Check the behavior without posting

After building core with the dev command above, run the [integration tests](test/Status.test.ts) from the repository root. They use controlled OAuth and HTTP responses to exercise read-only access, invalid history entries and recovery after a failed refresh. The recovery test mounts `App` with Effect UI’s `TestHost`, picks a status and mounts a fresh page to check that `Restore` reads the post without creating another one.

```sh
bun run --cwd examples/statusphere test:integration
```

## Optional extension for a shared timeline

For a feed across accounts, use [Tap](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/tap) with the status collection as both the signal and filter. The official [SimpleIndexer](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/tap/src/simple-indexer.ts) acknowledges events after the handler succeeds. In one SQLite transaction, deduplicate the event ID for that Tap database and upsert or delete the status by AT URI. Return only after commit so a failed transaction can be retried. This needs no new Effect adapter.
