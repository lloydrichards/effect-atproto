# One Bluesky post with Effect

## Preview without an account

Use Bun 1.5.0 and Node.js 24 or later. Build both SDKs from the repository root.

```sh
bun install --frozen-lockfile
bun run --cwd packages/core build
bun run --cwd packages/bsky build
cd examples/bluesky-bot
bun start "Hello from Effect!"
```

The command prints `Dry run Hello from Effect!`. It validates the text with `Post.Text` and makes no network requests, even when credentials are available.

## Follow one post through the code

Start at `bot` in [main.ts](main.ts). Both modes use [Post.Text](../../packages/bsky/src/Post.ts) to validate the argument. Preview prints the text and exits before reading account settings. Try an empty string with `bun start ""` to see validation fail locally.

Follow `publish` to see what changes when you supply `--publish`.

1. **Open a session.** In [session.ts](session.ts), `settings` decodes the environment with `Config`. The password and session tokens use redacted schemas. `login` calls `createSession` and registers `deleteSession` with `Effect.acquireRelease` before checking the returned account. A wrong DID, a different handle or an inactive account stops the write and still triggers sign-out.
2. **Write once.** Back in `publish`, `Effect.provideService` gives only `Post.create` the authenticated client. The `authorized` function in [session.ts](session.ts) adds the access token only to the exact create-record endpoint on the configured personal data server (PDS). The HTTP client rejects redirects during `publish`.
3. **Check the receipt.** The bot prints the record URI and CID as soon as the PDS acknowledges the write. `verify` uses the original public client to fetch the record by key and CID. `Post.PlainTextRecord` checks its type and shape. The bot compares the URI, CID, text and timestamp and prints `Verified.` when they match.
4. **Sign out.** `Effect.scoped` closes the session when `publish` finishes, including after a failed readback. The refresh token goes only to the delete-session endpoint. Login and logout each have a 15-second timeout. A failed logout prints a warning and leaves the publication result intact. The [Bluesky cookbook bot](https://github.com/bluesky-social/cookbook/blob/9f1c02c8a5484e4e82ded5202f4dc4c121aa6ac3/ts-bot/src/index.ts) shows how a scheduled bot keeps a session fresh across posts.

## Exercise the write locally

From `examples/bluesky-bot`, run the following with OpenSSL on your path. The [integration tests](test/Bot.test.ts) start a local HTTPS server and run the CLI with test credentials.

```sh
bun run test:integration
```

Compare the `wrong DID` and `wrong text` cases. The first signs out before any write. The second prints the receipt and exits with a verification error. Both check that sign-out ran. The `inactive` case also stops before writing.

In `failed write`, the server receives a post and returns HTTP 503. The bot reports “Write unconfirmed” and signs out. The server may have saved the post before the error, so automatically repeating the request could create a duplicate. The test checks that the bot made exactly one write attempt.

The stalled-request tests use Effect’s `TestClock` to advance the login and logout deadlines without waiting 15 seconds.

## Publish once to a test account

**This creates a public post.** Use a dedicated test account. Check its handle, DID, and PDS with your provider or the [repository explorer](../repo-explorer/README.md).

Create an [app password](https://bsky.app/settings/app-passwords). Keep your account password out of the bot. Set the following variables in your environment or an untracked `.env` file in this directory.

| Variable            | Value                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `BSKY_PDS`          | Trusted HTTPS origin of the test account's PDS, such as `https://pds.example.com`. This server receives the password. |
| `BSKY_TEST_HANDLE`  | Bare handle, such as `bot.example.com`                                                                                |
| `BSKY_TEST_DID`     | Expected account DID, copied independently of login                                                                   |
| `BSKY_APP_PASSWORD` | App password in the [usual four-group format](https://atproto.com/specs/xrpc#app-passwords), `xxxx-xxxx-xxxx-xxxx`    |

The bot compares handles case-insensitively and requires an exact DID match before posting.

```sh
bun start --publish "Hello from Effect!"
```

Expect the URI and CID on one line, followed by `Verified.` on the next.

If the write or verification fails, check the account before retrying. The post may already exist. If session cleanup fails, revoke the app password.

Next, [follow an emoji through Statusphere](../statusphere/README.md) to see how a browser app uses OAuth and a custom collection.
