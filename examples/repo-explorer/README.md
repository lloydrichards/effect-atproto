# Read a public repository

Use the same command to discover an account's collections and read records from one of them. You need a network connection and a bare handle that publishes `/.well-known/atproto-did` over HTTPS. You don't need an account or token.

## Run the explorer

Start at the repository root with Bun 1.5.0 and Node.js 24 or later.

```sh
bun install --frozen-lockfile
bun run --cwd packages/effect-atproto build
cd examples/repo-explorer
bun start jay.bsky.social
bun start jay.bsky.social app.bsky.feed.like --limit 3
```

The first `bun start` prints one summary. The second prints up to three records, one JSON object per line. These examples abbreviate the identifiers and add line breaks for readability. Live data changes.

```json
{
  "handle": "jay.bsky.social",
  "did": "did:plc:…",
  "origin": "https://…",
  "collections": ["app.bsky.feed.like"]
}
```

```json
{
  "uri": "at://did:plc:…/app.bsky.feed.like/…",
  "cid": "bafy…",
  "value": {
    "$type": "app.bsky.feed.like",
    "subject": { "uri": "at://…", "cid": "bafy…" }
  }
}
```

The outer `uri` identifies the like record. Its `cid` identifies that version of the record. Inside `value`, the like's `subject` points to the post that someone liked.

## Follow a request

[main.ts](main.ts) runs the command with Bun’s services and the Fetch HTTP client. Open [Explorer.ts](Explorer.ts) to follow the request itself.

1. **Read the arguments.** Start at `explorer` near the bottom of the file. The CLI validates the optional collection name with `Syntax.Nsid` and accepts a positive integer for `--limit`. The default is 50.
2. **Find the repository.** In `describeAccount`, [Identity.Resolver](../../packages/core/src/Identity.ts) resolves the handle and checks it against the DID document. `Identity.pdsOrigin` finds the personal data server (PDS). `XrpcClient.query(Repo.describeRepo, …)` asks that server for its collection list. The explorer stops if the DID in the reply differs from the resolved DID.
3. **Choose a stream.** Back in `Explorer.run`, a missing collection gives you `Stream.succeed(summary)`, a stream with one item. With a collection, the command checks that the PDS listed it. [Repo.listRecords](../../packages/core/src/Repo.ts) describes one page and `Repo.streamRecords` follows the server's cursors as needed.
4. **Check each record.** A valid AT URI can still name someone else’s record. `Stream.tap` decodes the outer URI with `AtUri.RecordPartsFromString` and checks the repository DID and collection against the request. A mismatch stops the stream before that line reaches stdout. The subject inside a like can point to any account.
5. **Print each result.** `writeJsonLines` encodes each object, appends a newline and writes it to stdout. The command supplies the resolver and XRPC client through Layers.

## Try the limits

The first account may have too few likes to fill a page. Try a larger collection. Use a temporary file so the count runs only if the command succeeds.

```sh
records=$(mktemp) &&
  bun start taylorlorenz.bsky.social app.bsky.feed.post --limit 120 > "$records" &&
  wc -l < "$records"
```

Each request asks for at most 100 records. If you see 120 lines, `Repo.streamRecords` followed a cursor and `Stream.take(120)` capped the total across pages. Live collections can shrink. If you get 100 lines or fewer, try another account with more than 100 public posts.

Try `bun start jay.bsky.social --limit 0` to see the CLI reject invalid input before making a request. If a later page fails, the command exits with a nonzero status and earlier lines remain in the file. An integer outside JavaScript's safe range stops decoding with `Invalid PDS response`.

## Test pagination offline

Run `bun run test:integration` from this directory after building core. The [tests](test/Explorer.test.ts) run the same command with `Command.runWith`, substitute HTTP responses and capture stdout. Compare the successful two-page read with the cases where the second page repeats a cursor, returns a different account’s record or fails.

Next, [preview a post](../bluesky-bot/README.md) and see how the bot reads back a specific version of a record.
