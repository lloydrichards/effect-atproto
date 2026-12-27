# Statusphere with Effect UI

Publish a one-emoji status to your personal data server (PDS). This example uses the local `@effect-atproto/core` workspace and reads your ten newest records directly from your PDS.

From the repository root, run the following with Bun 1.5.0 and Node.js 24 or later.

```sh
bun install --frozen-lockfile
bun run --cwd examples/statusphere dev
```

Open [Statusphere](http://127.0.0.1:5174/) or the local URL for your forwarded port. The OAuth client switches `localhost` to `127.0.0.1` and keeps the browser’s port. Enter your handle without `@`. If you decline permission to create records in `dev.lloydrichards.statusphere.status`, you can still read your history. Choose **Allow posting** to grant permission later.

**Picking an emoji publishes immediately.** Each click creates a public record with a new TID. Pick two different emoji, reload the page and check that the newer one appears above the earlier one. Sign out and reload again to check that the sign-in form returns. Signing out leaves published records in place.

## How it works

- [Effect UI](main.ts) runs account actions through a command service. The official browser OAuth client handles redirects, DPoP proofs, token refresh and revocation. Enter credentials only on your provider’s page. The client stores sessions in IndexedDB and the selected DID in local storage. The app keeps no separate session or token copy.
- [The Lexicon](lexicons/status.json) limits a status to one grapheme and 32 UTF-8 bytes. Both 😊 and 👩🏽‍💻 fit. Two adjacent emoji do not. After editing the JSON, run `bun run --cwd examples/statusphere lexicon:generate` to rebuild [Lexicons.ts](Lexicons.ts).
- [Status.ts](Status.ts) reads public history with the app’s `XrpcClient.Client` and skips invalid records. Each command provides a `CurrentAccount` from `XrpcClient.fromOAuthSession` for that action alone. Its client can write only to the verified PDS, and the picker checks the granted scopes before enabling posts.

## A shared timeline

For a feed across accounts, use [Tap](https://github.com/bluesky-social/indigo/tree/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/tap) with the status collection as both the signal and filter. The official [SimpleIndexer](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/tap/src/simple-indexer.ts) acknowledges events after the handler succeeds. In one SQLite transaction, deduplicate the event ID for that Tap database and upsert or delete the status by AT URI. Return only after commit so a failed transaction can be retried. This needs no new Effect adapter.
