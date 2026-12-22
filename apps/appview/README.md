# AppView

The AppView follows the [Relay](../relay/README.md), indexes text posts from both PDSes, and serves them in one public timeline.

## Which records appear

The AppView reads the text and timestamp of a Bluesky post from the Relay's verified CAR. It can index posts with languages, facets, replies, embeds and future fields, including 64-bit integers. The text-only timeline omits blank and embed-only posts. The demo has no label-aware presentation, so it omits any record carrying a `labels` field. This conservative rule does not provide full content moderation.

A valid CBOR value with unusable post fields or a hidden edit removes the old timeline entry at that URI. The same transaction saves the cursor, allowing the next commit to be indexed. Corrupt blocks, missing records in the diff, mismatched roots and storage failures still stop ingestion at the last committed checkpoint. This projection expects the demo Relay's verified feed and replay semantics.

## Account visibility

An inactive `#account` event hides the author's posts before pagination. The index keeps the rows so it can apply a verified change or restore an unchanged repository. An active event starts reconciliation. The posts stay hidden until the Relay publishes a verified commit or confirms the saved signed head with `#sync`. The index commits visibility, post changes, and the Relay checkpoint in one transaction.

## Run

Use `bun run dev` from the workspace root for the [full demo](../../.docs/agents/alchemy.md). The commands below run this app on its own.

Start the two PDSes and the Relay using the [Relay setup instructions](../relay/README.md#enable-the-public-repo-stream). From the workspace root, run:

```sh
APPVIEW_DB=/tmp/atproto-appview.sqlite bun run --cwd apps/appview start
curl 'http://127.0.0.1:9004/xrpc/com.example.appview.getTimeline?limit=10'
```

The query returns a `posts` array with each record's AT URI, CID, author DID, text, and creation time. It orders posts by creation time, newest first, with AT URI breaking ties. The default limit is 30 and the accepted range is 1 to 100. When a response includes a `cursor`, pass it as a query parameter with the same limit to read older entries. The cursor is exclusive. Use the same database path and Relay origin across restarts. The consumer inserts and updates posts by AT URI, removes deleted posts, and advances its Relay cursor in the same transaction. A fresh index reaches the same timeline by replaying the Relay log.

Copy [.env.example](.env.example) to `.env` to change the listen address or `RELAY_ORIGIN`. Start without `APPVIEW_DB` to run the [health endpoint](http://127.0.0.1:9004/health) on its own.

Browser timeline reads are allowed from `http://127.0.0.1:3000` by default. Set `CLIENT_ORIGIN` to the frontend's exact origin if it runs on another host or port.

On restart the AppView checks the replayed sequence and commit CID. For an account or sync event it compares the complete encoded payload at the saved sequence instead. Existing commit checkpoints remain valid after the schema upgrade. An unsequenced `#info` message never moves the checkpoint. An `OutdatedCursor` signal stops indexing because the Relay can no longer replay the saved event. If the Relay log has been replaced, the AppView stops indexing and keeps serving the saved timeline. To follow the replacement log, start with a fresh `APPVIEW_DB`.

Run `bun run --cwd apps/appview test` from the workspace root to exercise the two PDSes, Relay, and AppView together. See the [Relay replay instructions](../relay/README.md#enable-the-public-repo-stream) for the source of the cursor.
