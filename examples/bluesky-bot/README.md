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

## Publish once to a test account

**This creates a public post.** Use a dedicated test account. Check its handle, DID, and personal data server (PDS) with your provider or the [repository explorer](../repo-explorer/README.md).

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

The bot prints the URI and CID when the PDS acknowledges the write. It reads the record back and prints `Verified.` if the identifiers, record type, text, and timestamp match. It then signs out.

If the write or verification fails, check the account before retrying. The post may already exist. If session cleanup fails, revoke the app password.

## How the session works

The [Bluesky cookbook bot](https://github.com/bluesky-social/cookbook/blob/9f1c02c8a5484e4e82ded5202f4dc4c121aa6ac3/ts-bot/src/index.ts) uses `PasswordSession.login` to keep a session fresh across scheduled posts. This bot runs once. [session.ts](session.ts) defines two XRPC calls, `createSession` and `deleteSession`. It checks the account, sends the access token only with the write and uses the refresh token to sign out even if verification fails.
