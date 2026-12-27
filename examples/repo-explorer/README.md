# Read a public repository

From the repository root, use Bun to run the explorer without an account or token.

```sh
cd examples/repo-explorer
bun install --frozen-lockfile
bun start jay.bsky.social
bun start jay.bsky.social app.bsky.feed.like --limit 3
```

Use a bare handle that publishes `/.well-known/atproto-did` over HTTPS. The first command checks the handle against the DID document and prints the account's DID, personal data server (PDS) origin and collections.

Pass a collection from that list to stream one JSON object per record. `--limit` caps the total across pages and defaults to 50. If a later page fails, the CLI exits with a nonzero status and records already printed remain on stdout.

The JSON decoder rejects integers outside JavaScript’s safe range. A record containing one stops the stream with `Invalid PDS response`.
