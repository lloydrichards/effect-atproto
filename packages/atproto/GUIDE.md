# effect-atproto guide

Start with [a public profile query](README.md#read-a-public-profile). All examples use the `effect-atproto` entry point and Effect 4.2.1.

| Task                   | Examples                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read and write records | [Find a PDS](#read-a-repository-record) · [Define a collection](#define-a-collection) · [Batch writes](#nested-unions-and-batch-writes)                                                                 |
| Download media         | [Stream a public blob](#stream-a-public-blob)                                                                                                                                                           |
| Follow updates         | [Hosting status](#inspect-repository-heads-and-hosting-status) · [Signed snapshots](#work-with-signed-repository-snapshots) · [Repository events](#subscribe-to-repository-events-and-fetch-a-snapshot) |
| Build an XRPC API      | [Errors](#handle-xrpc-errors) · [HTTP bodies](#stream-an-http-body) · [Handlers](#serve-a-group) · [Subscriptions](#subscribe-to-an-event-stream)                                                       |
| Authenticate           | [Client sessions](#send-authenticated-requests) · [Protected routes](#protect-a-server-endpoint)                                                                                                        |
| Contribute             | [Generate descriptors](#generate-xrpc-descriptors) · [Build and test](#develop)                                                                                                                         |

## Upgrade from 0.1.1

During beta, minor releases can break compatibility. Version 0.2 changes public imports and call signatures. Install `effect@4.2.1` and, if you provide `SignedRepo.Repository.layer`, `@atproto/repo@0.13.0`. You can import each module from the package root or its own subpath.

| In 0.1.1                                                           | In 0.2                                                                                                                                                                     |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Identity.Did`, `Identity.Handle`, `Tid.Tid`                       | `Syntax.Did`, `Syntax.Handle`, `Syntax.Tid`                                                                                                                                |
| `LexiconJson.JsonValue`, `LexiconJson.JsonObject`, root `CidLink`  | `Lexicon.JsonValue`, `Lexicon.JsonObject`, `LexCbor.CidLink`                                                                                                               |
| `XrpcBody.json`, `XrpcBody.bytes`                                  | `Xrpc.json`, `Xrpc.bytes`                                                                                                                                                  |
| `yield* XrpcClient`, `XrpcClient["Service"]`                       | `yield* XrpcClient.Client`, type `XrpcClient.Client`                                                                                                                       |
| `XrpcError`, `XrpcRemoteError`                                     | `XrpcClient.UnaryError`, `XrpcClient.RemoteError`. Other client error classes also lose the `Xrpc` prefix. Keep existing `catchTag` strings.                               |
| `XrpcSession.client(session)`                                      | [`XrpcClient.fromSession(session)`](#send-authenticated-requests). Catch `XrpcSessionTransportError` directly on the call.                                                 |
| `Collection.make`, `Repo.collection`                               | [`Lexicon.collection`, `Repo.endpoints`](#define-a-collection). Use `key: "tid"` or `key: "any"` for generated keys. Custom key schemas require an explicit key on create. |
| `Repo.streamRecords(schema, options)`                              | `Repo.streamRecords(Repo.listRecords(schema), options)`. For collection checks, pass `Repo.endpoints(profile).listRecords` as the first argument.                          |
| `XrpcGroup.make`, separate `XrpcServer.handlers` and `layer` calls | [`XrpcServer.group`, `XrpcServer.layer(group, build)`](#serve-a-group)                                                                                                     |
| `.middleware(endpoint, RequireAccount)`, `RequireAccount.layer`    | [`.requireAccount(endpoint)`](#protect-a-server-endpoint). Provide `XrpcServer.AccountVerifier` directly and read `XrpcServer.CurrentAccount` in the handler.              |

Use `Option` from `effect` to check [identity lookups](#read-a-repository-record), [snapshot heads and missing records](#work-with-signed-repository-snapshots), [XRPC error metadata](#handle-xrpc-errors) and [subscription close reasons](#subscribe-to-an-event-stream). When opening a snapshot, omitting the third argument skips the head check. Passing `Option.none()` there requires an empty repository.

## Handle XRPC errors

Use `Effect.catchTag` to handle an invalid request (`XrpcRequestError`), transport failure (`XrpcTransportError`), remote XRPC error (`XrpcRemoteError`), or invalid response (`XrpcResponseError`). Inspect `XrpcClient.RemoteError.reason` to identify a declared error code. The HTTP status is always present. Use `Option` from `effect` to read `retryAfter`, `reason.message` on remote errors and `mediaType` on invalid responses. For example, `Option.getOrElse(error.reason.message, () => error.reason.code)` falls back to the code only when the server omitted the message.

Provide an Effect `HttpClient` that returns responses for error statuses so XRPC can decode them. Pass an explicit HTTP or HTTPS origin on every call. Use `Xrpc.procedure` for POST. Omit its output descriptor when success has no body.

Use `satisfies Xrpc.QueryOptions` or `satisfies Xrpc.ProcedureOptions` to keep the exact schema types when reusing options. Spreading an existing descriptor into the options also copies its identity, which the constructor rejects. Each descriptor needs a definite parameter schema and body kind for each declared field. If those vary at runtime, choose between complete descriptors. Pass arguments accepted by every possible endpoint and provide all the services they need. Narrow the endpoint first when their inputs differ.

## Look up a handle and describe a repository

Ask a provider for the DID behind a handle with `Identity.resolveHandle`. On a PDS that serves `Repo.describeRepo`, pass a handle or DID to list the collections with stored records. This example assumes the caller already knows the PDS origin.

`Repo.describeRepo` declares no errors in its Lexicon. The stock PDS returns HTTP 400 with `RepoNotFound` for a missing repository or `RepoDeactivated` for a deactivated account. In both cases, the client preserves the code in `XrpcClient.RemoteError.reason.code` with `reason._tag === "Undeclared"`.

The lookup helper accepts just the client's `query` method. Its type, `XrpcClient.Query`, lets TypeScript infer the parameters, result and declared errors from `Identity.resolveHandle`.

```ts
import { Identity, Repo, type Syntax, XrpcClient } from "effect-atproto";
import { Effect } from "effect";

const lookup = (
  query: XrpcClient.Query,
  origin: string,
  handle: Syntax.Handle,
) => query(Identity.resolveHandle, { origin, params: { handle } });

export const describe = Effect.fnUntraced(function* (
  origin: string,
  handle: Syntax.Handle,
) {
  const client = yield* XrpcClient.Client;
  const { did } = yield* lookup(client.query, origin, handle);
  return yield* client.query(Repo.describeRepo, {
    origin,
    params: { repo: did },
  });
});
```

The lookup can return the declared `HandleNotFound` error. The description includes the full `didDoc` JSON object and the PDS's `handleIsCorrect` flag. For independent verification, use the `Identity.Resolver` service's `resolveHandle` method, which checks the DID document's handle claim.

Use `XrpcClient.Procedure` and `XrpcClient.Subscribe` to pass the other two methods to helpers. If your library exports a function that returns `client.query`, TypeScript infers `XrpcClient.Query` as its return type.

The [host support table](https://github.com/lloydrichards/effect-atproto/blob/main/test/reference-pds/README.md#verify-discovery-and-sync) covers this example, repository status, paging and blob downloads. The stock PDS serves all six queries. The demo PDS serves only handle lookup, and only with local OAuth enabled. Its unsupported routes return an empty HTTP 404, which the SDK reports as `XrpcResponseError` with reason `error-envelope`.

## Read a repository record

To read a record directly from its Personal Data Server (PDS), find the PDS in the account's DID document. Pass your record schema to `Repo.getRecord`.

```ts
import { Identity, Repo, XrpcClient } from "effect-atproto";
import { Console, Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

const getProfileRecord = Repo.getRecord(
  Schema.Struct({
    $type: Schema.Literal("app.bsky.actor.profile"),
    displayName: Schema.optionalKey(Schema.String),
  }),
);

const layer = Layer.merge(Identity.Resolver.layer(), XrpcClient.layer).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const program = Effect.gen(function* () {
  const identity = yield* Identity.Resolver;
  const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
  const document = yield* identity.resolveDidDocument(did);
  const origin = Identity.pdsOrigin(document);

  if (Option.isNone(origin))
    return yield* Effect.fail("The account has no PDS origin.");

  const xrpc = yield* XrpcClient.Client;
  const { value } = yield* xrpc.query(getProfileRecord, {
    origin: origin.value,
    params: { repo: did, collection: "app.bsky.actor.profile", rkey: "self" },
  });
  yield* Console.log(value);
});

await Effect.runPromise(program.pipe(Effect.provide(layer)));
```

Both `Identity.parseWebDid` and `Identity.pdsOrigin` return `Option`. A custom `lookupHandle` callback can return `Effect.succeedSome(did)` for a match or `Effect.succeedNone` for a missing handle. The resolver reports a missing handle as `handle-not-found` and keeps transport failures in the error channel.

Pass a record schema to `Repo.listRecords` to read a collection or to `Repo.createRecord` to write through an authenticated client. `Identity.Resolver` supports `did:plc` and hostname-level `did:web`. Call the resolver’s `resolveHandle` or `resolveDid` method to verify the handle binding.

Pass a list descriptor to `Repo.streamRecords(Repo.listRecords(recordSchema), { origin, params })` to follow pages as an Effect Stream. For a defined collection, use `Repo.endpoints(profile).listRecords` to check the collection name and returned record URIs on every page. Supply the same repo, collection, and optional page size and direction you would pass to `Repo.listRecords`. For a custom descriptor, the request schema must accept every cursor its response can return. For example, `Stream.take(10)` stops requesting pages once it has ten records. The stream reports a repeated cursor as `Repo.RepeatedCursor`. [XRPC cursors and pagination](https://atproto.com/specs/xrpc#cursors-and-pagination)

Use `Repo.putRecord(recordSchema)` to write at a fixed record key and `Repo.deleteRecord` to remove the record. Pass the version's CID as `swapRecord` to reject a stale edit or delete. For `putRecord`, a null `swapRecord` requires the key to be unused. [Put record Lexicon](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/putRecord.json) · [Delete record Lexicon](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/deleteRecord.json)

## Define a collection

Use one schema for the collection NSID, record key and required `$type`. The example reads a profile with the fixed key `self` and keeps unrecognized fields for a later edit.

```ts
import { Lexicon, Repo } from "effect-atproto";
import { Schema } from "effect";

const profile = Lexicon.collection("app.bsky.actor.profile", {
  key: Schema.Literal("self"),
  fields: { displayName: Schema.optionalKey(Schema.String) },
});
const { getRecord, putRecord } = Repo.endpoints(profile);
const params = {
  repo: "did:plc:z72i7hdynmk6r22z27h6tvur",
  collection: profile.nsid,
  rkey: "self",
} as const;
```

Pass `getRecord` and `{ origin, params }` to the client above. To edit, spread the decoded record into the replacement, change the desired field and send `putRecord` through the account's authenticated client with the current CID as `swapRecord`. A text-only projection is insufficient for replacing a full record. The collection retains extensions at the top level. Nested field codecs control their own retention.

Use `key: "tid"` for timestamp keys and `key: "any"` for unrestricted record keys. Both let the PDS generate a TID when you omit `rkey`. With a custom schema such as `Schema.Literal("self")`, `Syntax.Nsid` or `Syntax.Tid`, callers must supply a key. The schema must require the key for both decoding and encoding. Wrapping it in `Schema.optionalKey` fails when you define the collection.

`Repo.endpoints` returns descriptors for get, list, create, put and delete. They check collection names, request keys and the collection and key in each returned record URI. If your definition could be one of several collections, narrow it by `nsid` before calling `Repo.endpoints`. This keeps the record and key paired with the right collection. Use `profile.record` independently with `LexCbor.from` when its fields match the native CBOR representation.

TypeScript infers `Lexicon.Collection<Id, Key, Fields>` for the definition. If a helper takes all five descriptors, give its parameter the type `Repo.Endpoints<typeof profile>`. For a helper that only reads a profile, use `Repo.Endpoint<typeof profile, "getRecord">`. Both keep the key fixed to `"self"`. To accept the decoded profile itself, use `typeof profile.record.Type`.

For a helper that accepts either a read or a write, use `Repo.Endpoint<typeof profile, "getRecord" | "putRecord">`. Check `descriptor._tag === "Query"` to select `getRecord`. The other branch gets `putRecord`. Both branches retain the fixed key.

### Nested unions and batch writes

```ts
import { Lexicon } from "effect-atproto";
import { Schema } from "effect";

const image = Lexicon.typedObject("com.example.embed#image", {
  alt: Schema.String,
});
const embeds = Schema.Array(Lexicon.openUnion([image]));
```

The inferred `Lexicon.TypedObject<Tag, Fields>` describes the image schema. Its decoded value, `typeof image.Type`, includes the literal `$type`, the required `alt` string and any extra fields.

A future tag retains its fields. An image missing `alt` fails validation. Use `Schema.Union` with typed objects for closed variants. For an open union, validate with the member schema before relying on its fields because a future member's discriminator has type `string`.

`Repo.applyWrites` describes a single batch request to a compatible PDS. Each element of `writes` uses the full tag such as `com.atproto.repo.applyWrites#create`. The corresponding record goes in `value`. Supply `swapCommit` to require a specific repository head. The descriptor validates the operation envelopes. The caller supplies collection-specific record validation. The local demo PDS currently implements only single-record writes.

## Inspect repository heads and hosting status

Use `Sync.getRepoStatus` to check whether a PDS or Relay hosts an active repository. The answer applies to the queried host. An inactive repository can have no `status` reason. A missing repository can produce the declared `RepoNotFound` error.

For a single query, use `XrpcClient.query` and pipe the result into an Effect operation. Provide `XrpcClient.layer` with your HTTP client when running the program.

```ts
import { Sync, XrpcClient, type Syntax } from "effect-atproto";
import { Effect } from "effect";

export const isActive = (origin: string, did: Syntax.Did) =>
  XrpcClient.query(Sync.getRepoStatus, { origin, params: { did } }).pipe(
    Effect.map((status) => status.active),
  );
```

When you need the head too, get the client once and skip the commit query for an inactive account.

```ts
import { Sync, XrpcClient, type Syntax } from "effect-atproto";
import { Effect } from "effect";

export const inspect = Effect.fnUntraced(function* (
  origin: string,
  did: Syntax.Did,
) {
  const client = yield* XrpcClient.Client;
  const request = { origin, params: { did } };
  const status = yield* client.query(Sync.getRepoStatus, request);
  if (!status.active) return { status };

  const commit = yield* client.query(Sync.getLatestCommit, request);
  return { status, commit };
});
```

`Sync.getLatestCommit` returns the commit CID in `cid` and the repository revision in `rev`. The repository can change between requests. A later read can fail with `RepoDeactivated` even if the status check succeeded.

Use `Sync.listRepos` to read one page at a time. Pass `params: {}` for the default of 500 repositories, or choose a limit from 1 to 1000. Each entry contains `did`, `head` (the commit CID) and `rev`. The host can omit `active` and `status`.

**On Bluesky's Relay (`bsky.network`), use a limit of at least 2.** With `limit: 1`, [Indigo omits the cursor](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/relay/handlers.go#L162-L166) even when more repositories exist. The Relay [lists only active accounts](https://github.com/bluesky-social/indigo/blob/1d18feb3822471dc3d2185a29e79d88bc8d4ae92/cmd/relay/relay/account.go#L310-L320). Check a specific DID with `Sync.getRepoStatus`. The stock PDS supports single-item pages and can include inactive accounts.

```ts
import { Sync, XrpcClient } from "effect-atproto";
import { Effect } from "effect";

export const readTwoPages = Effect.fnUntraced(function* (
  origin: string,
  limit = 100,
) {
  const client = yield* XrpcClient.Client;
  const params = { limit };
  const first = yield* client.query(Sync.listRepos, { origin, params });
  if (first.cursor === undefined) return first.repos;

  const second = yield* client.query(Sync.listRepos, {
    origin,
    params: { ...params, cursor: first.cursor },
  });
  return [...first.repos, ...second.repos];
});
```

Pass the cursor unchanged to the same host. It identifies a page boundary and cannot resume a repository subscription. The [reference PDS probe](https://github.com/lloydrichards/effect-atproto/blob/main/test/reference-pds/README.md#check-repository-sync) exercises these queries. The demo PDS and Relay do not serve them.

## Work with signed repository snapshots

Install the optional backend in the application that provides `SignedRepo.Repository.layer`.

```sh
npm install @atproto/repo@0.13.0
```

Provide `SignedRepo.Repository.layer` to open a committed CAR by account DID. Pass `Option.some(bytes)` for an existing snapshot or `Option.none()` for empty state. The same convention applies to the previous snapshot in `verify` and `recover`.

| Call                                               | Head check                                       |
| -------------------------------------------------- | ------------------------------------------------ |
| `repository.open(did, snapshot)`                   | Skip the persisted CID check.                    |
| `repository.open(did, snapshot, Option.none())`    | Require an empty repository.                     |
| `repository.open(did, snapshot, Option.some(cid))` | Require the CAR root to match the persisted CID. |

Read `snapshot.head` and the results of `getRecord` and `stageDelete` as `Option` values. Deleting a missing record returns `None` and creates no commit. A signed diff keeps its protocol values, including `since: null` on the first commit and `cid: null` on a deletion.

A PDS can call `snapshot.stageCreate`, `snapshot.stageUpdate`, or `snapshot.stageDelete` with its signing key and the repository path. For creates and updates, pass a `SignedRepo.RecordInput` with native CID links and byte arrays. To validate an open record and its extensions, use `Schema.decodeUnknownEffect(SignedRepo.RecordInput)(record)`. Convert JSON link and byte objects to their native representations first.

Each field read from `record[key]` has type `SignedRepo.RecordValue | undefined`. A value can contain nested maps, arrays, bytes and CID links. If you copy a validated record with `structuredClone`, the clone loses the CID methods. The standalone schema requires live CID links. Both staging methods restore the links in a private copy before encoding.

Persist the resulting full CAR and public diff together. A Relay can call `repository.verify` with the trusted signing DID, its last committed snapshot, and the incoming diff. Commit the returned CAR with the Relay checkpoint after verification succeeds.

The service checks CAR block hashes and continuity with the last verified head. The reference backend handles commit signing, signature verification, and MST changes. Both views use buffered CARs. The caller supplies durable storage and controls when a staged update becomes visible. [Repository specification](https://atproto.com/specs/repository)

## Subscribe to repository events and fetch a snapshot

Pass `Sync.subscribeRepos` to `XrpcClient.subscribe` with the PDS or Relay origin. The decoded messages have `_tag` values `#commit`, `#sync`, `#identity`, `#account`, and `#info`. Supply a saved `cursor` to replay events, or omit it to follow new events. [AT Protocol event stream](https://atproto.com/specs/event-stream)

The demo Relay consumes `#identity` privately. Its feed supports `#commit`, `#account`, `#sync` and `#info`. On reconnect the demo AppView requires the event at its saved sequence. It checks the commit CID for a commit and the entire payload for an account or sync event. Informational messages have no sequence.

The socket reader requests a 16 MiB high-water mark. If the adapter supports pausing, it resumes as the queue drains. Otherwise an overflow closes the socket. The reader delivers queued frames before reporting a read error.

Query `Sync.getRepo` with the account DID and omit `since` to fetch a full repository CAR. To recover a missed range of commits, call `SignedRepo.Repository.recover` with the previous snapshot and the fetched snapshot. The resulting diff describes the net creates, updates, and deletes between those heads. Match the recovered commit CID and revision against the upstream stream before saving its cursor. Use `Identity.signingKeys` to find account-controlled signing key candidates in the DID document. [AT Protocol sync](https://atproto.com/specs/sync) · [AT Protocol DID documents](https://atproto.com/specs/did#did-documents)

The [reference PDS test](https://github.com/lloydrichards/effect-atproto/blob/main/test/reference-pds/README.md) exercises both generated endpoints against the published Bluesky PDS.

## Stream a public blob

Pass the account DID and the raw CID from a record's blob reference to `Sync.getBlob`. Use the account's PDS origin. The `accept` callback checks the response's `contentType` and optional `contentLength` before the first write. For example, pass `(type, size) => type === "image/png" && size !== undefined && size <= 1_000_000` to require a PNG with a reported size of at most one megabyte.

```ts
import { Sync, XrpcClient, type Syntax } from "effect-atproto";
import { Effect, Stream } from "effect";

export const downloadBlob = <E, R>(
  origin: string,
  did: Syntax.Did,
  cid: string,
  accept: (contentType: string, contentLength: number | undefined) => boolean,
  writeChunk: (bytes: Uint8Array) => Effect.Effect<void, E, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;
      const blob = yield* client.query(Sync.getBlob, {
        origin,
        params: { did, cid },
      });
      if (!accept(blob.contentType, blob.contentLength))
        return yield* Effect.fail("Unexpected blob type or length" as const);

      yield* Stream.runForEach(blob.body, writeChunk);
      return {
        contentType: blob.contentType,
        contentLength: blob.contentLength,
      };
    }),
  );
```

The writer can fail or require services. Its error and service types appear in the returned Effect. Consume the body once inside `Effect.scoped`. Rejecting the headers or interrupting the reader closes the download.

The server reports the headers. If you need a hard size limit, count bytes in the writer too. The SDK checks the CID syntax and leaves verification of the downloaded bytes to the caller.

The [stock PDS probe](https://github.com/lloydrichards/effect-atproto/blob/main/test/reference-pds/README.md#check-repository-sync) receives `BlobNotFound` for an upload until a record references it. The demo PDS does not serve blobs.

## Stream an HTTP body

Use `Xrpc.bytes("application/vnd.ipld.car")` for a fixed type or `Xrpc.bytes("image/*")` to accept any image type. An upload takes `input: { body }` with a `Stream` of `Uint8Array` chunks. For a wildcard, add a concrete `contentType` such as `"image/png"`. You can also pass `contentLength` if known. The transport controls whether that header goes on the wire. It scopes the upload stream and releases its resources when streaming stops. Supply any other services the stream requires.

Open a download inside `Effect.scoped` to inspect its `contentType` and optional `contentLength` before reading. Consume the body once within that scope. The HTTP attempt closes when reading stops or the owning scope closes.

```ts
import { Sync, XrpcClient, type Syntax } from "effect-atproto";
import { Effect, Stream } from "effect";

const downloadRepo = (
  origin: string,
  did: Syntax.Did,
  writeChunk: (chunk: Uint8Array) => Effect.Effect<void>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;
      const download = yield* xrpc.query(Sync.getRepo, {
        origin,
        params: { did },
      });
      yield* Stream.runForEach(download.body, writeChunk);
    }),
  );
```

## Serve a group

Call `XrpcServer.group` with the shared descriptors. Use `XrpcServer.layer(group, builder => ...)` to register each handler with `.handle(endpoint, fn)`. A handler receives decoded `params` and `input` where declared. Use `Effect.fail(XrpcServer.error(code))` for a declared failure, and supply its HTTP status in the binding's `errorStatus` map. Supply handler dependencies to the resulting Layer. The application provides the Effect router and platform HTTP server.

Register one concrete descriptor with a literal NSID per `.handle` or `.requireAccount` call. Narrow the group before calling `XrpcServer.layer` when account protection varies at runtime. Build the handlers with the supplied builder each time. The Layer rejects cached bindings whose account protection differs from the group's policy.

The compiled example runs a query through those layers using Effect's in-process Web handler.

## Subscribe to an event stream

On both the client and server, a `traceFrame` callback returns `Effect.succeedSome(span)` to trace the frame or `Effect.succeedNone` to skip it. For subscription failures, the peer's close reason and the remote error's message are also `Option` values.

Supply a `Socket.WebSocketConstructor` such as Effect's global WebSocket Layer alongside the client. Each run opens one socket and closes it when reading stops. The stream scopes parameter encoding and message decoding. If the set of wire tags varies at runtime, define a subscription per message map and choose between the complete descriptors.

```ts
import { Xrpc, XrpcClient } from "effect-atproto";
import { Console, Effect, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";

const events = Xrpc.subscription("com.example.repos.events", {
  params: Schema.Struct({ cursor: Schema.optionalKey(Schema.Int) }),
  message: {
    "#commit": Schema.Struct({ seq: Schema.Int, blocks: Schema.Uint8Array }),
    "#info": Schema.Struct({ name: Schema.String }),
  },
  errors: ["FutureCursor"],
});

const layer = Layer.merge(
  XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  Socket.layerWebSocketConstructorGlobal,
);

const preview = (origin: string) =>
  Effect.gen(function* () {
    const xrpc = yield* XrpcClient.Client;
    const stream = xrpc.subscribe(events, { origin, params: { cursor: 42 } });
    yield* stream.pipe(Stream.take(10), Stream.runForEach(Console.log));
  }).pipe(Effect.provide(layer));
```

Run `preview(origin)` with `Effect.runPromise` to read up to ten messages from your stream server. Each message has a `_tag` and `payload`. For a sequenced feed, save the sequence after processing the event and send it as the next cursor. The source may replay the saved sequence after a reconnect.

To serve a public subscription, register the shared descriptor with `.handle(endpoint, fn)` and return a typed `Stream` from `fn`. A declared error ends the stream with a WebSocket error frame. Run the route on an Effect HTTP adapter that supports WebSocket upgrades.

## Send authenticated requests

Pass your OAuth session's verified PDS origin and DPoP transport to `XrpcClient.fromSession`. Use the bound client for JSON or bodyless XRPC calls. The client requires a `DPoP-Nonce` response header. Catch `XrpcSessionTransportError` on the call and inspect `error.reason` to distinguish a missing nonce (`"missing-nonce"`) from a failed send (`"send"`). Your OAuth transport owns sign-in, token refresh, and replay. [OAuth integration notes](https://github.com/lloydrichards/effect-atproto/blob/main/.docs/research/atproto/effect/oauth-reuse-audit.md)

Use `XrpcClient.SessionQuery` or `XrpcClient.SessionProcedure` for a helper that accepts a session client's method. Omit `origin` when calling it. The session selects the PDS.

## Protect a server endpoint

Call `group.requireAccount(endpoint)` on each protected endpoint. Provide your `XrpcServer.AccountVerifier` to the routes Layer.

```ts
import { Xrpc, XrpcServer } from "effect-atproto";
import { Effect, Layer, Schema } from "effect";

const whoAmI = Xrpc.query("com.example.account.whoAmI", {
  output: Xrpc.json(Schema.Struct({ did: Schema.String })),
});
const api = XrpcServer.group("account", whoAmI).requireAccount(whoAmI);
const accountRoutes = XrpcServer.layer(api, (builder) =>
  builder.handle(whoAmI, () =>
    Effect.map(XrpcServer.CurrentAccount, ({ did }) => ({ did })),
  ),
);

const routes = (verifier: XrpcServer.AccountVerifier["Service"]) => {
  const auth = Layer.succeed(XrpcServer.AccountVerifier, verifier);
  return accountRoutes.pipe(Layer.provide(auth));
};
```

If a helper takes `api.requireAccount` as an argument, use `XrpcServer.RequireAccount<typeof api>` for its parameter. The method accepts one query or procedure in the group and returns a group that keeps all earlier protections. A generic helper can call `group.requireAccount(Repo.deleteRecord)` when its constraint includes that endpoint, for example `G extends XrpcServer.Group<string, readonly [typeof Repo.deleteRecord]>`.

The verifier uses the deployment's public origin and audience to authenticate the request metadata. The middleware stops on a challenge before decoding the body, and supplies `XrpcServer.CurrentAccount` to handlers on verified requests. Check the account's grants before performing the requested operation. The built-in middleware owns challenge responses and adds the verifier's DPoP nonce to the protected route's rendered response.

## Generate XRPC descriptors

Run the generator from a repository checkout. The npm package includes the generated descriptors.

The [checked-in Lexicons](https://github.com/lloydrichards/effect-atproto/tree/main/packages/atproto/lexicons) are structural snapshots that omit descriptive prose. The [upstream documents at c359beb](https://github.com/bluesky-social/atproto/tree/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto) include [`sync.getBlob`](https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/lexicons/com/atproto/sync/getBlob.json), `identity.resolveHandle` and `repo.describeRepo`. The generator emits Effect Schema values and XRPC descriptors into `src/internal/RepoLexicons.ts`. `Identity` exposes the handle query, `Repo` exports repository queries and writes, and `Sync` exports discovery queries, blob and snapshot downloads, and the repository subscription.

After editing the local Lexicons, run these commands from the workspace root.

```sh
bun run --cwd packages/atproto lexicon:generate
bun run --cwd packages/atproto lexicon:check
```

The package type check detects stale output. The build compiles the checked-in TypeScript.

The generator emits `collections` for supported Lexicon v1 record definitions and `endpoints` for queries and procedures with JSON object, union or media-only byte bodies, and subscriptions whose message union references local object definitions. Subscription payloads preserve CBOR bytes and CID links. The XRPC client uses the frame header to select a payload schema and skips unfamiliar message tags. Optional and nullable fields are independent. Optional query defaults go on the wire, so an omitted `listRecords` limit sends `50`. `knownValues` keeps a field open to other strings. The generator reports unsupported reachable definitions with their location, including recursive references, blob declarations, grapheme bounds and JSON field defaults. Nested unions support local and external object references. The optional `closed` flag restricts a union to the declared members. [Lexicon specification](https://atproto.com/specs/lexicon) · [Event stream framing](https://atproto.com/specs/event-stream#framing)

## Develop

Install the workspace dependencies using the [repository setup instructions](https://github.com/lloydrichards/effect-atproto/blob/main/README.md#run-locally). Run these commands from `packages/atproto`.

```sh
bun run example       # build and exercise the compiled client and server
bun run dev           # watch and compile src/ into dist/
bun run type-check
bun run test              # public API tests on Node
bun run test:integration  # streaming and cancellation over loopback HTTP on Bun
bun run build
bun run pack:check        # compile and run generated Lexicons and check clean installs
```

Effect is the only required peer. The SDK handles AT Protocol CBOR and raw or DAG-CBOR CIDv1 links locally. Use `LexCbor.CidLinkFromString` to convert a lowercase base32 CID to a native link. CAR verification uses Web Crypto for SHA-256. Only the signed repository Layer loads the optional `@atproto/repo` peer.

The Node suite checks canonical CBOR bytes and block CIDs against the [official data model fixtures](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b/data-model). From the repository root, run `bun run test:fixtures` to check the syntax and JSON fixtures against the [documented differences](https://github.com/lloydrichards/effect-atproto/blob/main/test/interop/README.md). For example, `Syntax.Cid` accepts the [AT Protocol CID profile](https://atproto.com/specs/data-model#link-and-cid-formats). The broader interoperability suite also lists generic CID strings outside this profile.

Build the package before importing it from another workspace. The root `bun run dev` rebuilds the package when its source changes.

Place future public APIs in `src/` and export them from `src/index.ts`. Keep implementation details in `src/internal/` when needed. Use `.js` extensions for relative imports in compiled library code.

Libraries that export inferred queries or blob downloads can use `Xrpc.Query`, `Xrpc.Json`, `Xrpc.Bytes` and `Xrpc.ByteBody` in their declarations. The package check emits a library's declarations from a clean install and compiles a second consumer against them.

Place package tests in `test/`. For source-level tests, import the public entry through `../src/index.js`. Use the package name to check the compiled entry. See the [testing skill](https://github.com/lloydrichards/effect-atproto/blob/main/.agents/skills/atproto-testing/SKILL.md).

See the [XRPC API design](https://github.com/lloydrichards/effect-atproto/blob/main/.docs/research/atproto/effect/xrpc-api-design.md) for the public contract and [network services](https://github.com/lloydrichards/effect-atproto/blob/main/.docs/research/atproto/protocol/network-services.md) for the roles of the PDS, Relay and AppView.
