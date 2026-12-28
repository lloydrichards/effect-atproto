# Learn the SDKs through examples

Start with a public read, then follow a write from the command line or the browser. Each guide runs against the SDKs in this checkout. You can run each example on its own without starting the local stack.

| Example                                                       | What to follow in the code                                                     | Account and network                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| 1. [Explore a repository](repo-explorer/README.md)            | Resolve a handle, query the account's server and stream records across pages.  | Public reads. No account required.                               |
| 2. [Preview a Bluesky post](bluesky-bot/README.md)            | Validate input, scope a login to one write and check the receipt.              | Preview runs offline. Only `--publish` creates a public post.    |
| 3. [Publish an emoji with Statusphere](statusphere/README.md) | Follow a browser event through Effect UI, OAuth and a generated record schema. | Sign in to read history. Picking an emoji publishes immediately. |

Use Bun 1.5.0 and Node.js 24 or later. Start each guide at the repository root. The bot and Statusphere guides include tests that exercise writes locally without credentials.

For more on the client and repository operations, see the [core SDK guide](../packages/core/GUIDE.md). For Bluesky-specific operations, see the [Bluesky SDK](../packages/bsky/README.md).
