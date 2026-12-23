/**
 * Inspect repository heads, download blobs and snapshots, and follow
 * repository events from a PDS or Relay.
 *
 * Pass a query descriptor such as {@link getLatestCommit} to
 * {@link XrpcClient.query}. For live updates, pass {@link subscribeRepos}
 * to {@link XrpcClient.subscribe}. Your application chooses the host and
 * stores its own checkpoints.
 *
 * ## Quickstart
 *
 * **Example** (List the first ten repositories on a Relay)
 *
 * ```ts
 * import { Console, Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { Sync, XrpcClient } from "effect-atproto";
 *
 * const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));
 *
 * const list = Effect.gen(function* () {
 *   const client = yield* XrpcClient;
 *   const page = yield* client.query(Sync.listRepos, {
 *     origin: "https://bsky.network",
 *     params: { limit: 10 },
 *   });
 *   for (const repo of page.repos) {
 *     yield* Console.log(repo.did, repo.rev);
 *   }
 * });
 *
 * await Effect.runPromise(list.pipe(Effect.provide(layer)));
 * ```
 */

import { endpoints } from "./RepoLexicons.js";

/**
 * Download a public blob from the account's PDS by DID and blob CID.
 * Inspect `contentType` and the optional `contentLength` before reading
 * the body once within the request's scope.
 *
 * **Gotchas**
 *
 * The client checks the CID syntax. The caller must verify downloaded
 * bytes against that CID if required. Enforce any hard size limit while
 * reading, since the reported length can be absent or inaccurate.
 *
 * **Example** (Stream a PNG to a writer)
 *
 * ```ts
 * import { Effect, Stream } from "effect";
 * import { Sync, type Syntax, XrpcClient } from "effect-atproto";
 *
 * const download = (
 *   origin: string,
 *   did: Syntax.Did,
 *   cid: string,
 *   write: (bytes: Uint8Array) => Effect.Effect<void>,
 * ) =>
 *   Effect.gen(function* () {
 *     const client = yield* XrpcClient;
 *     const blob = yield* client.query(Sync.getBlob, { origin, params: { did, cid } });
 *     if (blob.contentType !== "image/png") {
 *       return yield* Effect.fail("Expected a PNG" as const);
 *     }
 *     yield* Stream.runForEach(blob.body, write);
 *   }).pipe(Effect.scoped);
 * ```
 */
export const getBlob = endpoints["com.atproto.sync.getBlob"];

/**
 * Query the current commit CID and revision of a repository by DID.
 * The result identifies the head at the time of the request.
 *
 * **Gotchas**
 *
 * An inactive repository can fail this query. Use {@link getRepoStatus}
 * for hosting status and handle changes between requests.
 *
 * **Example** (Compare a saved commit CID with the current head)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { Sync, type Syntax, XrpcClient } from "effect-atproto";
 *
 * const isCurrent = (origin: string, did: Syntax.Did, saved: string) =>
 *   Effect.gen(function* () {
 *     const client = yield* XrpcClient;
 *     const head = yield* client.query(Sync.getLatestCommit, {
 *       origin,
 *       params: { did },
 *     });
 *     return head.cid === saved;
 *   });
 * ```
 */
export const getLatestCommit = endpoints["com.atproto.sync.getLatestCommit"];

/**
 * Download a repository as a CAR byte stream. Supply the account DID and
 * omit `since` for a full snapshot. To request changes since a revision,
 * pass its {@link Tid.Tid} as `since`.
 *
 * **Details**
 *
 * Consume the body once within the same Effect scope as the request.
 * Use a full snapshot with {@link SignedRepo.Repository.recover} to
 * recover after missing events.
 *
 * **Example** (Write a full snapshot one chunk at a time)
 *
 * ```ts
 * import { Effect, Stream } from "effect";
 * import { Sync, type Syntax, XrpcClient } from "effect-atproto";
 *
 * const saveSnapshot = (
 *   origin: string,
 *   did: Syntax.Did,
 *   write: (chunk: Uint8Array) => Effect.Effect<void>,
 * ) =>
 *   Effect.gen(function* () {
 *     const client = yield* XrpcClient;
 *     const archive = yield* client.query(Sync.getRepo, {
 *       origin,
 *       params: { did },
 *     });
 *     yield* Stream.runForEach(archive.body, write);
 *   }).pipe(Effect.scoped);
 * ```
 */
export const getRepo = endpoints["com.atproto.sync.getRepo"];

/**
 * Ask a PDS or Relay whether it hosts an active repository for a DID.
 * The result applies to that host. An inactive repository can lack a
 * `status` reason. A missing repository can produce `RepoNotFound`.
 *
 * **Example** (Display a reason even if the host omits the status)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { Sync, type Syntax, XrpcClient } from "effect-atproto";
 *
 * const describe = (origin: string, did: Syntax.Did) =>
 *   Effect.gen(function* () {
 *     const client = yield* XrpcClient;
 *     const repo = yield* client.query(Sync.getRepoStatus, {
 *       origin,
 *       params: { did },
 *     });
 *     return repo.active ? "active" : (repo.status ?? "inactive");
 *   });
 * ```
 */
export const getRepoStatus = endpoints["com.atproto.sync.getRepoStatus"];

/**
 * Read one page of repository heads from a PDS or Relay. Each entry
 * includes the DID, commit CID (`head`) and revision (`rev`).
 *
 * **Details**
 *
 * Pass `params: {}` for the default limit of 500 or request 1 to 1000
 * repositories. Pass the returned `cursor` unchanged to the same host
 * to continue. Stop when the response omits the cursor.
 *
 * **Gotchas**
 *
 * On Bluesky's Relay, use a limit of at least 2. The Relay can omit the
 * cursor on a single-item page even when more repositories are available.
 *
 * **Example** (Resume a listing from the previous page's cursor)
 *
 * ```ts
 * import { Sync, XrpcClient } from "effect-atproto";
 *
 * const nextPage = (origin: string, cursor: string) =>
 *   XrpcClient.use((client) =>
 *     client.query(Sync.listRepos, { origin, params: { cursor, limit: 100 } }),
 *   );
 * ```
 */
export const listRepos = endpoints["com.atproto.sync.listRepos"];

/**
 * Follow a public repository event stream over WebSocket. Omit `cursor`
 * for live events or pass a saved sequence number to request replay.
 *
 * **Details**
 *
 * Use `_tag` to narrow the payload of a `#commit`, `#sync`, `#identity`,
 * `#account` or `#info` message. Info messages have no sequence number.
 * The client requires a WebSocket constructor when you run the stream.
 *
 * **Gotchas**
 *
 * Persist a checkpoint only after processing the event. To reconnect,
 * build a new stream with the saved cursor. If the host reports an
 * outdated cursor, use {@link getRepo} to fetch a full snapshot for
 * each affected account.
 *
 * **Example** (Inspect up to ten events after a checkpoint)
 *
 * ```ts
 * import { Console, Effect, Stream } from "effect";
 * import { Socket } from "effect/socket";
 * import { Sync, XrpcClient } from "effect-atproto";
 *
 * const inspect = (origin: string, cursor: number) =>
 *   Effect.gen(function* () {
 *     const client = yield* XrpcClient;
 *     const events = client.subscribe(Sync.subscribeRepos, {
 *       origin,
 *       params: { cursor },
 *     });
 *     yield* Stream.runForEach(Stream.take(events, 10), (event) =>
 *       event._tag === "#info"
 *         ? Console.log(event.payload.name)
 *         : Console.log(event.payload.seq, event._tag),
 *     );
 *   }).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));
 * ```
 */
export const subscribeRepos = endpoints["com.atproto.sync.subscribeRepos"];
