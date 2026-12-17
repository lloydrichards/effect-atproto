---
type: Specification
title: AT Protocol synchronization and Jetstream
description: Follow repository changes with the verifiable firehose or consume a filtered JSON feed from Jetstream.
tags: [atproto, sync, firehose, jetstream, websocket]
sources:
  - id: sync
    resource: https://atproto.com/specs/sync
    title: AT Protocol Sync specification
  - id: event-stream
    resource: https://atproto.com/specs/event-stream
    title: AT Protocol Event Stream specification
  - id: jetstream
    resource: https://bsky.network/docs/jetstream/
    title: Bluesky Protocol Services Jetstream
  - id: jetstream-wire
    resource: https://github.com/bluesky-social/jetstream/blob/main/docs/README.md
    title: Jetstream service design and wire contract
  - id: jetstream-legacy
    resource: https://github.com/bluesky-social/jetstream-legacy
    title: Bluesky Jetstream v1 documentation
---

# AT Protocol synchronization and Jetstream

The `com.atproto.sync.subscribeRepos` firehose exposes public repository updates. A PDS emits events for its own accounts. A relay subscribes to multiple PDSes and emits an aggregate stream. The stream carries replayable recent events, while `com.atproto.sync.getRepo` provides a current CAR export of a repository. Use both for verified synchronization. [^sync]

## Firehose consumer

- Open a WebSocket at `/xrpc/com.atproto.sync.subscribeRepos`. A binary frame contains two consecutive DRISL-CBOR objects, the header and body. Decode the stream envelope before looking at the event subtype or any embedded CAR bytes. Handle error and informational messages as connection and replay signals. [^event-stream] [^sync]
- Keep the stream sequence cursor separate from the per-DID repository revision and tree root. The firehose cursor is scoped to provider hostname and endpoint. Replay within the window can repeat the event at the supplied cursor, so commit progress after processing and make duplicate handling safe. An expired cursor begins at the oldest available event with an informational signal. A future cursor is an error. [^event-stream] [^sync]
- `#commit` includes a signed commit in a CAR slice plus record operations. Verify CIDs and the commit signature against resolved identity, confirm that message metadata agrees with the commit, then check revision and prior tree root against tracked repository state. The spec describes applying record operations in reverse to test that the transition reaches the previous root. `#sync` supplies the signed current commit and can signal that a full CAR fetch is needed. See [repositories](repositories.md). [^sync]
- An `#identity` event signals that cached [identity](identity.md) data may need refreshing. An `#account` event supplies hosting status at the emitting service. Status can differ by provider or relay. Signed repository data provides verifiability for the delivered state. A relay may omit a repository altogether without a detectable gap for that repository. [^sync]

The [PDS restart spike](../effect/signed-repo-restart.md) shows a related writer failure. With separate writes, an update can survive in the repository and be absent from the tail of a valid event stream. The spike verified that a single transaction kept the saved repository and replayed stream at the same commit across process death. The [concurrent write spike](../effect/concurrent-pds-restart.md) tracks a shared stream sequence and separate repository revisions for two accounts on one PDS.

## Jetstream consumer

Jetstream consumes the firehose, decodes records, and supplies JSON with server-side filters. Bluesky runs public instances and provides software to self-host it. Jetstream v2 uses the `network.bsky.jetstream.subscribeEvents` XRPC endpoint and the `xrpc.v1.json` WebSocket subprotocol. Its selectors include collections, DIDs, and event kinds. Legacy v1 uses a distinct `/subscribe` protocol with Unix-microsecond timestamps. [^jetstream] [^jetstream-legacy]

The v2 cursor is a sequence assigned by Jetstream. Reconnecting at sequence `N` replays from `N` inclusively. If the cursor is older than the live lookback window, v2 can return `CursorTooOld` before the WebSocket upgrade. An archive replay can fill that gap. [^jetstream] [^jetstream-wire]

Applications such as bots or filtered search feeds can use Jetstream when they trust the provider's decoded events. A verifiable repository mirror needs the raw firehose and CAR exports for signed commits and tree evidence. [^jetstream] [^sync]

## SDK research questions

- Model transport acquisition and cleanup, event decoding, cursor persistence, and recovery independently. Give a firehose sequence and a Jetstream cursor distinct types. Include provider identity and filter configuration in stored checkpoints where relevant. [Effect streams and resources](../effect/streams-and-resources.md) maps these boundaries to runtime primitives.
- Test replay duplication, interrupted processing before checkpointing, expired and future cursors, bounded backpressure, and interruption closing the socket.
- Treat verified repository synchronization as an additional capability with separate fixtures for signature verification, a broken per-DID commit chain, full CAR resync, and replay of updates that arrived during recovery.

[^sync]: [AT Protocol Sync specification](https://atproto.com/specs/sync).

[^event-stream]: [AT Protocol Event Stream specification](https://atproto.com/specs/event-stream).

[^jetstream]: [Bluesky Protocol Services Jetstream](https://bsky.network/docs/jetstream/).

[^jetstream-wire]: [Jetstream service design and wire contract](https://github.com/bluesky-social/jetstream/blob/main/docs/README.md).

[^jetstream-legacy]: [Bluesky Jetstream v1 documentation](https://github.com/bluesky-social/jetstream-legacy).
