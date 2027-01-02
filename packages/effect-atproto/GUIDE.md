# effect-atproto guide

Start with [a public profile query](README.md#read-a-public-profile). All examples use `effect-atproto` and Effect 4.2.1.

| Task                   | Examples                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read and write records | [Find a PDS](#read-a-repository-record) · [Define a collection](#define-a-collection) · [Batch writes](#nested-unions-and-batch-writes)                                                                 |
| Download media         | [Stream a public blob](#stream-a-public-blob)                                                                                                                                                           |
| Follow updates         | [Hosting status](#inspect-repository-heads-and-hosting-status) · [Signed snapshots](#work-with-signed-repository-snapshots) · [Repository events](#subscribe-to-repository-events-and-fetch-a-snapshot) |
| Build an XRPC API      | [Errors](#handle-xrpc-errors) · [HTTP bodies](#stream-an-http-body) · [Handlers](#serve-a-group) · [Subscriptions](#subscribe-to-an-event-stream)                                                       |
| Authenticate           | [Service tokens](#sign-a-service-query-at-dispatch) · [Client sessions](#send-authenticated-requests) · [Protected routes](#protect-a-server-endpoint)                                                  |
| Generate TypeScript    | [Use a local Lexicon](#generate-a-collection) · [Regenerate bundled descriptors](#generate-xrpc-descriptors)                                                                                            |
| Contribute             | [Build and test](#develop)                                                                                                                                                                              |

## Handle XRPC errors

Use `Effect.catchTag` to handle an invalid request (`XrpcRequestError`), transport failure (`XrpcTransportError`), remote XRPC error (`XrpcRemoteError`), or invalid response (`XrpcResponseError`). Inspect `XrpcClient.RemoteError.reason` to identify a declared error code. The HTTP status is always present. Use `Option` from `effect` to read `retryAfter`, `reason.message` on remote errors and `mediaType` on invalid responses. For example, `Option.getOrElse(error.reason.message, () => error.reason.code)` falls back to the code only when the server omitted the message.

Provide an Effect `HttpClient` that returns responses for error statuses so XRPC can decode them. Pass an explicit HTTP or HTTPS origin on every call. Use `Xrpc.procedure` for POST. Omit its output descriptor when success has no body.

Use `satisfies Xrpc.QueryOptions` or `satisfies Xrpc.ProcedureOptions` to keep the exact schema types when reusing options. Spreading an existing descriptor into the options also copies its identity, which the constructor rejects. Each descriptor needs a definite parameter schema and body kind for each declared field. If those vary at runtime, choose between complete descriptors. Pass arguments accepted by every possible endpoint and provide all the services they need. Narrow the endpoint first when their inputs differ.

## Look up a handle and describe a repository

Ask a provider for the DID behind a handle with `Identity.resolveHandleQuery`. On a PDS that serves `Repo.describeRepo`, pass a handle or DID to list the collections with stored records. This example assumes the caller already knows the PDS origin.

`Repo.describeRepo` declares no errors in its Lexicon. The stock PDS returns HTTP 400 with `RepoNotFound` for a missing repository or `RepoDeactivated` for a deactivated account. In both cases, the client preserves the code in `XrpcClient.RemoteError.reason.code` with `reason._tag === "Undeclared"`.

```ts
import { Identity, Repo, type Syntax, XrpcClient } from "effect-atproto";
import { Effect } from "effect";

export const describe = Effect.fnUntraced(function* (
  origin: string,
  handle: Syntax.Handle,
) {
  const client = yield* XrpcClient.Client;
  const { did } = yield* client.query(Identity.resolveHandleQuery, {
    origin,
    params: { handle },
  });
  return yield* client.query(Repo.describeRepo, {
    origin,
    params: { repo: did },
  });
});
```

The lookup can return the declared `HandleNotFound` error. The description includes the full `didDoc` JSON object and the PDS's `handleIsCorrect` flag. For independent verification, use the `Identity.Resolver` service's `resolveHandle` method, which checks the DID document's handle claim.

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

const layer = Layer.merge(
  Identity.Resolver.layer(),
  XrpcClient.Client.layer,
).pipe(Layer.provide(FetchHttpClient.layer));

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

Both `Identity.parseWebDid` and `Identity.pdsOrigin` return `Option`. A custom `lookupHandle` callback can return `Effect.succeedSome(did)` for a match or `Effect.succeedNone` for a missing handle. The resolver reports a missing handle with `reason._tag === "HandleNotFound"` and keeps transport failures in the error channel.

Pass a record schema to `Repo.listRecords` to read a collection or to `Repo.createRecord` to write through an authenticated client. `Identity.Resolver` supports `did:plc` and hostname-level `did:web`. Call the resolver’s `resolveHandle` or `resolveDid` method to verify the handle binding.

Pass a list descriptor to `Repo.streamRecords(Repo.listRecords(recordSchema), { origin, params })` to follow pages as an Effect Stream. For a defined collection, use `Repo.endpoints(profile).listRecords` to check the collection name and returned record URIs on every page. Supply the same repo, collection, and optional page size and direction you would pass to `Repo.listRecords`. For a custom descriptor, the request schema must accept every cursor its response can return. For example, `Stream.take(10)` stops requesting pages once it has ten records. The stream reports a repeated cursor as `Repo.RepeatedCursor`. [XRPC cursors and pagination](https://atproto.com/specs/xrpc#cursors-and-pagination)

Use `Repo.putRecord(recordSchema)` to write at a fixed record key and `Repo.deleteRecord` to remove the record. Pass the version's CID as `swapRecord` to reject a stale edit or delete. For `putRecord`, a null `swapRecord` requires the key to be unused. [Put record Lexicon](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/putRecord.json) · [Delete record Lexicon](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/deleteRecord.json)

## Define a collection

Use one schema for the collection NSID, record key and required `$type`. The example reads a profile with the fixed key `self` and keeps unrecognized fields for a later edit.

For JSON schemas, import `Lexicon` from `effect-atproto/Lexicon` so esbuild can omit the CBOR codec.

```ts
import * as Lexicon from "effect-atproto/Lexicon";
import * as Repo from "effect-atproto/Repo";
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

Use `key: "tid"` for timestamp keys and `key: "any"` for unrestricted record keys. Both let the PDS generate a TID when you omit `rkey`. With a custom schema such as `Schema.Literal("self")`, `Syntax.Nsid` or `Syntax.Tid`, callers must supply a key. Both the key and the record schema must require their value during decoding and encoding. Put optional fields and decoding defaults inside the record. To accept multiple shapes, use one `Schema.Union` or choose a complete descriptor before making the call.

`Repo.endpoints` returns descriptors for get, list, create, put and delete. They check collection names, request keys and the collection and key in each returned record URI. A `Schema.is` guard checks the key’s wire shape. Decode or encode the response to run transformations and asynchronous checks. If your definition could be one of several collections, narrow it by `nsid` before calling `Repo.endpoints`. This keeps the record and key paired with the right collection. Use `profile.record` independently with `LexCbor.from` when its fields match the native CBOR representation.

TypeScript infers `Lexicon.Collection<Id, Key, Fields>` for the definition. If a helper takes all five descriptors, give its parameter the type `Repo.Endpoints<typeof profile>`. For a helper that only reads a profile, use `Repo.Endpoint<typeof profile, "getRecord">`. Both keep the key fixed to `"self"`. To accept the decoded profile itself, use `typeof profile.record.Type`.

For a helper that accepts either a read or a write, use `Repo.Endpoint<typeof profile, "getRecord" | "putRecord">`. Check `descriptor._tag === "Query"` to select `getRecord`. The other branch gets `putRecord`. Both branches retain the fixed key.

### Nested unions and batch writes

```ts
import * as Lexicon from "effect-atproto/Lexicon";
import { Schema } from "effect";

const image = Lexicon.typedObject("com.example.embed#image", {
  alt: Schema.String,
});
const embeds = Schema.Array(Lexicon.openUnion([image]));
```

The inferred `Lexicon.TypedObject<Tag, Fields>` describes the image schema. Its decoded value, `typeof image.Type`, includes the literal `$type`, the required `alt` string and any extra fields.

A future tag retains its fields. An image missing `alt` fails validation. Use `Schema.Union` with typed objects for closed variants. For an open union, validate with the member schema before relying on its fields because a future member's discriminator has type `string`.

`Repo.applyWrites` describes a single batch request to a compatible PDS. Each element of `writes` uses the full tag such as `com.atproto.repo.applyWrites#create`. The corresponding record goes in `value`. Supply `swapCommit` to require a specific repository head. The descriptor checks the operation tags and JSON structure. Validate each record with its collection schema before sending. The PDS checks authorization, enforces the head condition and commits the batch atomically. When present, results follow request order. Create and update receipts carry an `AtUri.Record` and a `Syntax.Cid`.

## Inspect repository heads and hosting status

Use `Sync.getRepoStatus` to check whether a PDS or Relay hosts an active repository. The answer applies to the queried host. An inactive repository can have no `status` reason. A missing repository can produce the declared `RepoNotFound` error.

For a single query, use `XrpcClient.query` and pipe the result into an Effect operation. Provide `XrpcClient.Client.layer` with your HTTP client when running the program.

If you bundle an HTTP-only client with esbuild, import both `Sync` and `XrpcClient` from their own subpaths as shown below. Importing either module from the package root can keep unused CBOR or WebSocket code in the bundle.

```ts
import * as Sync from "effect-atproto/Sync";
import type * as Syntax from "effect-atproto/Syntax";
import * as XrpcClient from "effect-atproto/XrpcClient";
import { Effect } from "effect";

export const isActive = (origin: string, did: Syntax.Did) =>
  XrpcClient.query(Sync.getRepoStatus, { origin, params: { did } }).pipe(
    Effect.map((status) => status.active),
  );
```

When you need the head too, get the client once and skip the commit query for an inactive account.

```ts
import * as Sync from "effect-atproto/Sync";
import type * as Syntax from "effect-atproto/Syntax";
import * as XrpcClient from "effect-atproto/XrpcClient";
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
import * as Sync from "effect-atproto/Sync";
import * as XrpcClient from "effect-atproto/XrpcClient";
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

Pass the cursor unchanged to the same host. It identifies a page boundary and cannot resume a repository subscription.

## Work with signed repository snapshots

Install the optional backend in the application that provides `SignedRepo.Repository.layer`.

```sh
npm install @atproto/repo@0.13.0
```

Provide `SignedRepo.Repository.layer` to open a committed CAR by account DID. Pass `Option.some(bytes)` for an existing snapshot or `Option.none()` for empty state. The same convention applies to the previous snapshot in `verify` and `recover`.

| Call                                                             | Head check                                       |
| ---------------------------------------------------------------- | ------------------------------------------------ |
| `repository.open({ did, bytes })`                                | Skip the persisted CID check.                    |
| `repository.open({ did, bytes, expectedCid: Option.none() })`    | Require an empty repository.                     |
| `repository.open({ did, bytes, expectedCid: Option.some(cid) })` | Require the CAR root to match the persisted CID. |

Read `snapshot.head` and the results of `getRecord` and `stageDelete` as `Option` values. Deleting a missing record returns `None` and creates no commit. A signed diff keeps its protocol values, including `since: null` on the first commit and `cid: null` on a deletion.

Provide `SignedRepo.Signer.layerFromKeypair({ accountDid, keypair })` for writes. Read and verification programs need only the repository layer. A PDS can call `snapshot.stageCreate({ collection, rkey, record })`, `snapshot.stageUpdate({ collection, rkey, record })` or `snapshot.stageDelete({ collection, rkey })`. To sign 1–200 writes together, use `snapshot.stageWrites({ writes })`. Every input has a result, including updates that leave the content unchanged.

A custom signer supplies its account DID, public key DID, algorithm identifier and an Effect that signs the commit bytes. Capture provider dependencies in its layer and use `SignedRepo.Signer.layer(provider)` to validate both DIDs. Inspect `SigningError.reason._tag` to distinguish an account mismatch, a provider outage and a rejected request.

For creates and updates, pass a `SignedRepo.RecordInput` with native CID links and byte arrays. To validate an open record and its extensions, use `Schema.decodeUnknownEffect(SignedRepo.RecordInput)(record)`. Convert JSON link and byte objects to their native representations first.

Each field read from `record[key]` has type `SignedRepo.RecordValue | undefined`. A value can contain nested maps, arrays, bytes and CID links. If you copy a validated record with `structuredClone`, the clone loses the CID methods. The standalone schema requires live CID links. Both staging methods restore the links in a private copy before encoding.

Persist the resulting full CAR and public diff together. A Relay calls `repository.verify({ did, signingKey, previous, event })` with the trusted signing DID, its last committed snapshot and the incoming diff. Commit the returned CAR with the Relay checkpoint after verification succeeds.

The service checks CAR block hashes and continuity with the last verified head. The reference backend handles commit signing, signature verification, and MST changes. Snapshot staging and Relay verification use buffered CARs. The caller supplies durable storage and controls when a staged update becomes visible. [Repository specification](https://atproto.com/specs/repository)

### Read and stage from local blocks

When the PDS already stores blocks by CID, call `repository.openBlocks({ did, root, get })` inside `Effect.scoped`. Use `Option.none()` for a new account or `Option.some(commitCid)` for a trusted local head. Capture the storage service in `get` and return an Effect of `Option<Uint8Array>` with `SignedRepo.RepositoryError` for storage failures. Keep that head's blocks readable throughout the scope. The view checks each fetched block against its CID. Authenticate the head separately before trusting it.

When reopening a store, compare `yield* view.recordIndex` with the persisted index before deleting shared blocks. This operation walks the tree in key order and returns each path and CID without fetching record bodies. A missing index entry can make a live block look unused. Reject an inconsistent index before accepting writes.

Use `view.getRecord({ collection, rkey })` for a point lookup or `view.stageWrites({ writes })` to sign a batch. Both follow only the required tree paths. Before saving the result, check that the stored head still matches `root`. In one transaction, insert `added` by CID, apply `diff.ops` to the record index, discard only unreferenced CIDs from `removed`, set the head to `diff.commit` and append the signed event. Multiple paths may share a record block. Open a new view for the next head.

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
  cid: Syntax.Cid,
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

Supply a `Socket.WebSocketConstructor` such as Effect's global WebSocket Layer to `XrpcClient.subscribe`. Each run opens one socket and closes it when reading stops. The stream scopes parameter encoding and message decoding. If the set of wire tags varies at runtime, define a subscription per message map and choose between the complete descriptors.

```ts
import { Xrpc, XrpcClient } from "effect-atproto";
import { Console, Effect, Schema, Stream } from "effect";
import { Socket } from "effect/socket";

const events = Xrpc.subscription("com.example.repos.events", {
  params: Schema.Struct({ cursor: Schema.optionalKey(Schema.Int) }),
  message: {
    "#commit": Schema.Struct({ seq: Schema.Int, blocks: Schema.Uint8Array }),
    "#info": Schema.Struct({ name: Schema.String }),
  },
  errors: ["FutureCursor"],
});

const preview = (origin: string) =>
  XrpcClient.subscribe(events, { origin, params: { cursor: 42 } }).pipe(
    Stream.take(10),
    Stream.runForEach(Console.log),
    Effect.provide(Socket.layerWebSocketConstructorGlobal),
  );
```

Run `preview(origin)` with `Effect.runPromise` to read up to ten messages from your stream server. Each message has a `_tag` and `payload`. For a sequenced feed, save the sequence after processing the event and send it as the next cursor. The source may replay the saved sequence after a reconnect.

To serve a public subscription, register the shared descriptor with `.handle(endpoint, fn)` and return a typed `Stream` from `fn`. A declared error ends the stream with a WebSocket error frame. Run the route on an Effect HTTP adapter that supports WebSocket upgrades.

## Sign a service query at dispatch

For a service that accepts a fresh bearer token per request, build a private client for each allowed operation. This example lists messages from a fixed mailbox. The application supplies `issueToken`, which signs for that mailbox’s audience and the requested NSID. For a user’s OAuth grant, use [a managed session](#send-authenticated-requests).

```ts
import { Effect, Option, Redacted, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
} from "effect/http";
import * as Xrpc from "effect-atproto/Xrpc";
import * as XrpcClient from "effect-atproto/XrpcClient";

const origin = "https://mailbox.example";
const list = Xrpc.query("com.example.mailbox.list", {
  params: Schema.Struct({
    limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  }),
  output: Xrpc.json(Schema.Struct({ messages: Schema.Array(Schema.String) })),
});

export const makeList = Effect.fnUntraced(function* (
  issueToken: (
    nsid: typeof list.nsid,
  ) => Effect.Effect<Redacted.Redacted<string>, unknown>,
) {
  const http = yield* HttpClient.HttpClient;
  const url = `${origin}/xrpc/${list.nsid}`;
  const signed = http.pipe(
    HttpClient.mapRequestEffect((request) => {
      const failure = (description: string) =>
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, description }),
        });

      if (request.method !== "GET" || request.url !== url) {
        return Effect.fail(failure("Unexpected mailbox destination"));
      }
      return issueToken(list.nsid).pipe(
        Effect.map((token) => HttpClientRequest.bearerToken(request, token)),
        Effect.mapError(() => failure("Could not sign the mailbox request")),
      );
    }),
  );
  const client = yield* XrpcClient.Client.make.pipe(
    Effect.provideService(HttpClient.HttpClient, signed),
  );

  return Effect.fnUntraced(function* (limit: number) {
    const init = yield* Effect.serviceOption(FetchHttpClient.RequestInit);
    return yield* client.query(list, { origin, params: { limit } }).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        ...Option.getOrUndefined(init),
        redirect: "error",
      }),
    );
  });
});
```

Provide `FetchHttpClient.layer` and bind `const listMessages = yield* makeList(issueToken)` once in your application Layer. Running `listMessages(101)` fails parameter validation before signing. Each retry of `listMessages(10)` runs the signer again. Keep retries bounded and limited to transient failures.

The check runs after the supplied HTTP client’s request transformations. Fetch keeps the caller’s other options and rejects redirects. Use a transport that runs this check on every attempt. A transport that forwards or replays a signed request internally can bypass it.

## Send authenticated requests

Import `Sessions` from `effect-atproto/oauth`. Choose one platform Layer per application registration. The shared subpath works with Effect alone.

Prefer the managed browser or Node adapter. Both check that the PDS still matches the selected grant when credentials refresh.

- **Browser** — Install `@atproto/oauth-client-browser@0.6.2`. Provide `layer(options)` from `effect-atproto/oauth/browser`. [Statusphere](https://github.com/lloydrichards/effect-atproto/blob/main/examples/statusphere/Browser.ts) uses `BrowserSession` for the tab binding, callback fragment and selected grant. The application handles navigation.
- **Node** — Install `@atproto/oauth-client-node@0.7.0`. Provide `layer(options)` from `effect-atproto/oauth/node` with a protected fetch transport and a `Store` Layer. Protect credentials at rest, atomically claim attempts and condition updates on the stored phase and version. See the [storage contract](https://github.com/lloydrichards/effect-atproto/blob/main/packages/oauth/README.md#node).
- **Custom adapter** — Provide `Sessions.layer(acquireAdapter)`.

Pass a handle or DID, scopes including `atproto`, a redacted context binding and a continuation key to `beginLogin`. Open the returned URL. Pass the original callback parameters and binding to `completeLogin`. Associate the returned `sessionId` with the signed-in user. Check ownership before restoring or closing a grant. Keep the Layer alive through the last authenticated request. If you provide it locally, return the request result so the client finishes its work before the scope closes.

```ts
import { Effect } from "effect";
import { Sessions, type SessionId } from "effect-atproto/oauth";
import { Post } from "effect-atproto/bsky";

export const publishWithGrant = (id: SessionId, text: string) =>
  Sessions.use((sessions) => sessions.restore(id)).pipe(
    Effect.flatMap((account) => Post.createWithSession(account, { text })),
  );
```

A restored account contains a DID, PDS origin, granted scope and a bound client. The adapter handles refresh. Both platform adapters check `matchesGrant(expectedDid)` on successful token responses before the OAuth client normalizes them. A failed local `signOut` returns `OAuthStoreError`. After local closure the result describes issuer cleanup or a previous closure.

For a custom signed transport, enforce the bound PDS origin and require a signed request at the final network dispatch, including on every retry. An official OAuth session can refresh inside `fetchHandler`. If the PDS changes, an absolute URL can send the body unsigned to the former host. A relative path can send it to the new host. Reject either change before sending and require a fresh login.

Pass the verified origin and guarded DPoP transport to `XrpcClient.fromSession`. The client requires a `DPoP-Nonce` response header. Catch `XrpcSessionTransportError` on the call and inspect `error.reason._tag` to distinguish a missing nonce (`"MissingNonce"`) from a failed send (`"Send"`). Use `Effect.catchReason("XrpcSessionTransportError", "Send", ...)` to handle the adapter’s typed failure in `reason.cause`. Your OAuth transport owns sign-in, token refresh, and replay. [OAuth grant ownership and recovery](https://github.com/lloydrichards/effect-atproto/blob/main/.docs/research/atproto/effect/oauth-client-api-design.md#authenticate-at-the-pds)

Use `XrpcClient.SessionQuery` or `XrpcClient.SessionProcedure` for a helper that accepts a session client's method. Omit `origin` when calling it. The session selects the PDS.

### Choose a service and labelers

Pass `routing` to a session query or procedure to select a proxy, labelers, or both for that call. The PDS receives the request and reads the selections from `atproto-proxy` and `atproto-accept-labelers`. Supply the service fragment without `#`. If a labeler occurs more than once, any `redact: true` takes precedence.

```ts
import { Schema } from "effect";
import { Syntax, Xrpc } from "effect-atproto";
import type { Account } from "effect-atproto/oauth";

const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Syntax.AtIdentifier }),
  output: Xrpc.json(Schema.Struct({ did: Syntax.Did })),
});

export const profileThroughPds = (account: Account) =>
  account.client.query(getProfile, {
    params: { actor: account.did },
    routing: {
      proxy: { did: "did:web:api.bsky.app", service: "bsky_appview" },
      labelers: [{ did: "did:web:mod.example.com", redact: true }],
    },
  });
```

For settings loaded from configuration, decode them with `Schema.decodeUnknownEffect(XrpcClient.SessionRouting)`. Invalid selections fail the call with `InvalidRouting` before the session sends anything. A redirect or a missing nonce on the final response also fails the call, including after the OAuth client retries a nonce challenge.

### Upload a file

Pass a `Uint8Array` and a concrete MIME type to `Repo.uploadBlob`. The session can resend the bytes after a nonce challenge. It rejects one-shot streams before sending. For streaming uploads, use an authenticated `XrpcClient.Client` and open a fresh stream for each attempt.

```ts
import { Effect } from "effect";
import { Repo, type XrpcClient } from "effect-atproto";

export const uploadImage = (
  client: XrpcClient.SessionClient,
  png: Uint8Array,
) =>
  client
    .procedure(Repo.uploadBlob, {
      input: { body: png, contentType: "image/png" },
    })
    .pipe(Effect.map(({ blob }) => blob));
```

Store the returned reference in a record before the PDS expires the temporary upload. A field such as `Lexicon.blob({ accept: ["image/*"], maxSize: 2_000_000 })` checks the reference metadata. The PDS checks the stored file and controls when it becomes public and when it is removed.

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

## Generate a collection

Save the [Statusphere Lexicon](https://github.com/lloydrichards/effect-atproto/blob/main/examples/statusphere/lexicons/status.json) as `lexicons/status.json`. For this Node build script, install `@effect/platform-node@4.2.1` as a dev dependency. Save the script as `generate.mjs` and run `node generate.mjs`.

```js
import { NodeFileSystem, NodePath } from "@effect/platform-node";
import { Effect, FileSystem } from "effect";
import * as LexiconGenerator from "effect-atproto/lexicon-generator";

const build = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const source = yield* LexiconGenerator.readDirectory("lexicons").pipe(
    Effect.flatMap(LexiconGenerator.generate),
  );
  yield* fs.writeFileString("Statusphere.ts", source);
});

await Effect.runPromise(
  build.pipe(Effect.provide([NodeFileSystem.layer, NodePath.layer])),
);
```

Compile the result with your app. The generated collection contains an ordinary Effect Schema. Derive the record type, decode untrusted values and construct typed repository operations from that collection.

```ts
import { pipe, Schema } from "effect";
import { Repo } from "effect-atproto";
import { collections } from "./Statusphere.js";

const status = collections["dev.lloydrichards.statusphere.status"];
export const statuses = pipe(status, Repo.endpoints);
export type Status = typeof status.record.Type;
export const decodeStatus = status.record.pipe(Schema.decodeUnknownEffect);
```

Pass all referenced documents in the same call. `readDirectory` reads JSON files recursively. For a single file, use `readSource(path)`. For imported JSON, use `Schema.decodeUnknownEffect(LexiconGenerator.Document)`. For JSON text, use `DocumentFromJsonString` or pass `{ name, contents }` directly to `generate` to keep a file name in diagnostics.

`generate` needs no platform services. It checks reachable definitions, resolves references by document ID and emits `collections` for records and `endpoints` for XRPC operations. By default, the generated module imports only Effect and the SDK.

Generated JSON objects preserve additional fields when you decode and encode them, including nested references. For a referenced object, omit `$type` or use its canonical tag. A direct reference to a record requires the record's NSID as `$type`, even when the reference ends in `#main`. Union variants also require their tag.

Use `enum` for a closed set of strings or integers and `const` for a single string, integer or boolean. The generated types preserve those literals. `knownValues` is advisory. It leaves the string type open and adds no literal hints. The generator checks literal values against the field's bounds and format. Query parameters keep only declared fields and apply defaults to omitted optional keys. A default must satisfy the field's constraints and cannot appear alongside `const`.

File reads and writes can fail with `PlatformError`. A `LexiconGenerationError` carries a `location` and a tagged `reason`. For example, `Effect.catchReason("LexiconGenerationError", "UnresolvedReference", ...)` gives the handler the missing `ref`. Invalid documents and malformed definitions retain their Schema error in `reason.cause`.

### Export named fragments

Pass `{ fragments: true }` to `generate` to export every object and string definition in the bundle. This works even when the documents contain no records or operations. Import `fragments` from the generated file and use `fragments["com.example.defs#item"]` as an Effect Schema. For an object or string named `main`, use the bare NSID. Records and operations stay in `collections` and `endpoints`. Empty maps are omitted.

A fragment uses the same JSON codec as a direct field reference. It honors `representation: "native"` and application checks. A subscription's named objects are also available as JSON fragments, independently of the CBOR message schemas on its endpoint. Enabling fragment exports checks previously unused object and string definitions, so include their dependencies and register any extensions they use.

### Decode bytes and links

Pass `{ representation: "native" }` to `LexiconGenerator.generate` when application code needs binary data. The default `"json"` keeps the JSON objects. Both modes encode JSON. Query parameters, string fields with `format: "cid"` and CBOR subscription messages keep their existing types.

| Lexicon field | JSON wire value          | Native value                 |
| ------------- | ------------------------ | ---------------------------- |
| `bytes`       | `{ $bytes: "AP8=" }`     | `Uint8Array.of(0, 255)`      |
| `cid-link`    | `{ $link: cid }`         | `LexCbor.CidLink`            |
| `blob`        | `ref` contains a `$link` | `ref` is a `LexCbor.CidLink` |
| `unknown`     | An ordinary JSON map     | `Lexicon.NativeObject`       |

The generated schema's `Type` describes the decoded fields and its `Encoded` type describes the wire fields. Native conversion reaches nested arrays, extra fields and future union variants. Byte limits count decoded bytes. Unpadded input is accepted and encoding adds standard base64 padding. Compare links with `.equals()` or use `.toString()` to get a canonical CID.

For a standalone fragment containing binary data, generate a native schema and decode the JSON at the application boundary.

```ts
import { Effect } from "effect";
import * as Generator from "effect-atproto/lexicon-generator";

const build = Generator.readDirectory("lexicons").pipe(
  Effect.flatMap((sources) =>
    Generator.generate(sources, { fragments: true, representation: "native" }),
  ),
);
```

Write the result to `generated/Native.ts`. For a definition named `item-1` in `com.example.defs`, decode untrusted data with its generated schema.

```ts
import { Schema } from "effect";
import { fragments } from "./generated/Native.js";

const item = fragments["com.example.defs#item-1"];
const decodeItem = Schema.decodeUnknownEffect(item);
```

A collection and every direct reference to its record share the same tagged schema and application checks. Handwritten collections can also pass a complete record codec as `Lexicon.collection(id, { key, tagged: codec })`. Use `Lexicon.object(fields, Lexicon.NativeValue)` or `Lexicon.object(fields, Lexicon.JsonValue)` to validate each declared field once and apply the value codec to extra fields.

Choose extra values compatible with every field. For example, pair `Lexicon.NativeBytes` with `Lexicon.NativeValue`. A decoded `Lexicon.JsonLink` preserves the `Syntax.Cid` brand on `$link`. Its wire input accepts a plain string.

`Lexicon.openUnion(members, { fallback: Lexicon.NativeValue })` decodes extra fields on future variants as native values. Use `Lexicon.nativeTypedObject` for matching behavior on known members. Each member keeps its own codec. Choose `Lexicon.JsonValue` for JSON validation on future variants or omit the options to leave validation of extra fields to the enclosing transport.

Map keys must be nonempty and strings must contain well-formed Unicode. Use the bare NSID for a main definition and a fragment such as `#variant-1` for a named variant. The wire tag cannot end in `#main`. A blob field requires the modern tagged shape with a raw CID and a concrete MIME type. The SDK limits generic values to 256 nested containers and independently limits chains of generated objects to 256. These are SDK safeguards.

Use `collection.record` directly with JSON Repo operations. To write a native record block, use `LexCbor.from(Schema.toType(collection.record))`. Passing the JSON codec directly to `LexCbor.from` would store JSON byte and link wrappers as CBOR maps.

### Validate application extensions

Register the `x-` properties your application accepts. For example, a string field with `"x-pattern": "^[a-z]+$"` can require lowercase letters. An object with `"x-strict": true` can reject undeclared keys. Put the bindings in your build script and pass `{ extensions }` to `generate`.

```ts
import { Result, Schema } from "effect";
import * as Generator from "effect-atproto/lexicon-generator";

export const extensions = {
  "x-pattern": Generator.check({
    on: "string",
    argument: Schema.String,
    from: "./checks.mjs",
    name: "pattern",
    args: (source) =>
      Result.try({
        try: () => [new RegExp(source, "u").source],
        catch: () => "Expected a valid Unicode regular expression.",
      }),
  }),
  "x-strict": Generator.check({
    on: "object",
    argument: Schema.Literal(true),
    from: "./checks.mjs",
    name: "strictKeys",
    args: (_, site) => Result.succeed([site.declaredKeys]),
  }),
};

export const build = (sources: ReadonlyArray<Generator.Source>) =>
  Generator.generate(sources, { extensions });
```

Ship these filter factories in `checks.mts` beside the generated file. The generated module imports the factories it uses. Type-check both files together to verify the factory names and signatures.

```ts
import { Schema } from "effect";

export const pattern = (source: string) =>
  Schema.isPattern(new RegExp(source, "u"));

export const strictKeys = (keys: ReadonlyArray<string>) => {
  const allowed = new Set(keys);
  return Schema.makeFilter(
    (value: object) => Object.keys(value).every((key) => allowed.has(key)),
    { expected: "only declared keys" },
  );
};
```

The build script controls the imports. The Lexicon supplies JSON data. Use reviewed patterns because an expensive regular expression can stall validation. The generator decodes each argument and calls `args` during generation. Without `args`, the factory receives the decoded value. Return `Result.succeed(args)` to supply factory arguments or `Result.fail(message)` to explain a problem at the extension path. Choose a message safe to display. Unexpected exceptions get a generic diagnostic. For a conditional rule, check that both field names appear in `site.declaredKeys` before returning them.

Checks run on decode and encode, inside optional and nullable wrappers. Object checks see decoded values, including native extension fields. A check’s `site.mode` describes the transport. They can narrow accepted values on strings, integers, booleans and objects. They preserve the inferred type and all standard constraints. Object keys include the required `$type` for records and union members. A strict check on an ordinary reference can therefore reject an optional tag. Put a record check on its inner `record` object.

Unregistered extensions and unsupported placements fail generation. Omit defaults on checked query parameters because the generator cannot run application filters to verify them. Untagged CBOR objects discard extra keys before validation, so they cannot use object checks. For a custom record shape, pass your schema as `record` to `Lexicon.collection`.

## Generate XRPC descriptors

After editing the [Lexicons](https://github.com/lloydrichards/effect-atproto/tree/main/packages/core/lexicons), regenerate `src/internal/RepoLexicons.ts` from the repository root.

```sh
bun run --cwd packages/core lexicon:generate
bun run --cwd packages/core lexicon:check
```

The generator reports unsupported definitions with their location. Commit the generated descriptors with the Lexicons.

## Develop

[Install the workspace dependencies](https://github.com/lloydrichards/effect-atproto/blob/main/README.md#run-locally). Run these commands from `packages/core`.

```sh
bun run example           # build and exercise the client and server
bun run dev               # watch src/ and compile into dist/
bun run type-check
bun run test              # public API tests on Node
bun run test:integration  # loopback HTTP tests on Bun
```

From the repository root, run `bun run --cwd packages/effect-atproto build` to compile the combined SDK or `bun run --cwd packages/effect-atproto pack:check` to test a clean install. See the [testing guide](https://github.com/lloydrichards/effect-atproto/blob/main/.docs/agents/testing.md) for interoperability checks.
