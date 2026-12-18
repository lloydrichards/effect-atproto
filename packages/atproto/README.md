# @repo/atproto

Private ESM library for shared Effect-based AT Protocol code. Define an XRPC endpoint once and use it with the client and server. The package supports JSON, streaming byte bodies, WebSocket subscriptions, and declared XRPC errors.

## Draft SDK coverage

| Area               | Package API                                                                                                                                                                                                                        | Reference SDK boundary                                                                                                                    |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Identity           | `Identity.Resolver` checks handle-to-DID and DID-to-handle bindings. It resolves `did:plc` and hostname-level `did:web` documents. Handle lookup uses HTTPS by default and accepts a caller-supplied lookup.                       | The browser OAuth client still owns discovery and identity binding during authorization and token exchange.                               |
| Repository records | `Repo.getRecord`, `Repo.listRecords`, and `Repo.createRecord` specialize generated Lexicon descriptors with a caller-supplied record schema. `SignedRepo.Repository` opens snapshots and stages or verifies signed create updates. | The shared repository service uses `@atproto/repo` for MST mutation and diff verification. The PDS supplies its signing key.              |
| Sync and storage   | `Car.read` and `Car.write` handle buffered CAR v1 framing, root presence, and block hash checks. `LexCbor.from` combines a binary codec with a record or event schema.                                                             | `@atproto/lex-cbor` and `@atproto/lex-data` supply binary and CID primitives.                                                             |
| Authenticated XRPC | `XrpcSession.client` binds JSON or bodyless calls to one PDS origin and checks the final response for `DPoP-Nonce`. `RequireAccount` provides verified identity to server handlers.                                                | The browser SDK supplies DPoP proofs, retries, refresh and session storage. The reference provider supplies the demo issuer and verifier. |

Effect's OAuth proposal omits PAR, and the audited Yielded OAuth APIs target generic OAuth and bearer tokens. The AT Protocol OAuth profile requires PAR and DPoP together. See the [Effect proposal](https://github.com/Effect-TS/effect/pull/11247), [Yielded OAuth API](https://yielded.dev/auth/reference/oauth/), [AT Protocol OAuth profile](https://atproto.com/specs/oauth), and [OAuth reuse audit](../../.docs/research/atproto/effect/oauth-reuse-audit.md).

Broader repository and sync endpoint coverage is a candidate for the public draft. A native OAuth client also needs an interoperable discovery and PAR flow, DPoP nonce handling, and tested session refresh and revocation. Identity resolution on a server requires an HTTP transport with the deployment's outbound network policy.

## Generate XRPC descriptors

The [checked-in Lexicons](lexicons/) are structural snapshots of the upstream `createRecord`, `getRecord`, `listRecords`, shared `defs`, `getRepo`, and `subscribeRepos` documents. They omit descriptive prose. The generator emits Effect Schema values and XRPC descriptors into `src/RepoLexicons.ts`. `Repo` adapts those descriptors to caller-supplied codecs. `Sync` exports the snapshot query and subscription. [Upstream repository Lexicons](https://github.com/bluesky-social/atproto/tree/main/lexicons/com/atproto/repo) · [Upstream sync Lexicons](https://github.com/bluesky-social/atproto/tree/main/lexicons/com/atproto/sync)

Run from the workspace root after editing the local Lexicons.

```sh
bun run --cwd packages/atproto lexicon:generate
bun run --cwd packages/atproto lexicon:check
```

Package type-check also checks for stale output. The build uses the committed TypeScript and has no generation or network step.

The generator covers Lexicon v1 queries and procedures with JSON object or media-only byte bodies, and subscriptions whose message union references local object definitions. Subscription payloads preserve CBOR bytes and CID links. The XRPC client uses the frame header to select a payload schema and skips unfamiliar message tags. Optional and nullable fields are independent. Optional query defaults go on the wire, so an omitted `listRecords` limit sends `50`. `knownValues` keeps a field open to other strings. The generator reports unsupported reachable definitions with their location, including record declarations, nested unions, recursive references, and JSON field defaults. [Lexicon specification](https://atproto.com/specs/lexicon) · [Event stream framing](https://atproto.com/specs/event-stream#framing)

## Read a repository record

Find the PDS in the account's DID document, then pass the record's Lexicon schema to `Repo.getRecord`.

```ts
import { Identity, Repo, XrpcClient } from "@repo/atproto";
import { Console, Effect, Layer, Schema } from "effect";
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

  if (origin === undefined)
    return yield* Effect.fail("The account has no PDS origin.");

  const xrpc = yield* XrpcClient;
  const { value } = yield* xrpc.query(getProfileRecord, {
    origin,
    params: { repo: did, collection: "app.bsky.actor.profile", rkey: "self" },
  });
  yield* Console.log(value);
});

await Effect.runPromise(program.pipe(Effect.provide(layer)));
```

## Work with signed repository snapshots

Provide `SignedRepo.Repository.layer` to open a committed CAR by account DID. A PDS can call `snapshot.stageCreate` with its signing key and a record. Persist the resulting full CAR and public diff together. A Relay can call `repository.verify` with the trusted signing DID, its last committed snapshot, and the incoming diff. Commit the returned CAR with the Relay checkpoint after verification succeeds.

The shared service covers create-only updates for the demo. It checks CAR block hashes and continuity with the last verified head. The reference backend handles commit signing, signature verification, and MST changes. Both views use buffered CARs. The caller supplies durable storage and controls when a staged update becomes visible. [Repository specification](https://atproto.com/specs/repository) · [Independent CAR verification probe](../../experiments/signed-repo/README.md)

## Subscribe to repository events and fetch a snapshot

Pass `Sync.subscribeRepos` to `XrpcClient.subscribe` with the PDS or Relay origin. The decoded messages have `_tag` values `#commit`, `#sync`, `#identity`, `#account`, and `#info`. Supply a saved `cursor` to replay events, or omit it to follow new events. The demo specializes the generated contract for create-only commits and informational messages. [AT Protocol event stream](https://atproto.com/specs/event-stream)

Use the generated `Sync.getRepo` descriptor to stream a full repository CAR. Give the account DID and omit `since`. The demo Relay uses `SignedRepo.Repository.recover` to check the full snapshot and derive a create-only transition from its previous snapshot. Match the recovered commit CID and revision against the upstream stream before saving its cursor. `Identity.signingKeys` extracts account-controlled Multikey candidates from a resolved DID document. [AT Protocol sync](https://atproto.com/specs/sync) · [AT Protocol DID documents](https://atproto.com/specs/did#did-documents)

The [reference PDS experiment](../../experiments/oauth-reference/README.md) exercises both generated endpoints against the published Bluesky PDS.

## Read a public profile

```ts
import { Xrpc, XrpcBody, XrpcClient } from "@repo/atproto";
import { Console, Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Schema.String }),
  output: XrpcBody.json(
    Schema.Struct({
      did: Schema.String,
      handle: Schema.String,
      displayName: Schema.optionalKey(Schema.String),
    }),
  ),
});

const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

const program = Effect.gen(function* () {
  const xrpc = yield* XrpcClient;
  const profile = yield* xrpc.query(getProfile, {
    origin: "https://public.api.bsky.app",
    params: { actor: "bsky.app" },
  });
  yield* Console.log(profile);
});

await Effect.runPromise(program.pipe(Effect.provide(layer)));
```

The parameter schema encodes the values sent on the wire. The response schema decides which fields the application reads. Use `Effect.catchTag` to handle an invalid request (`XrpcRequestError`), transport failure (`XrpcTransportError`), remote XRPC error (`XrpcRemoteError`), or invalid HTTP response (`XrpcResponseError`). HTTP errors include the status and any `Retry-After` header. `XrpcRemoteError.reason` distinguishes a declared error code from another server code.

The layer expects an Effect `HttpClient` that returns HTTP responses across statuses. The caller supplies services required by the endpoint schemas. Pass an explicit HTTP(S) origin on every call. Use `Xrpc.procedure` for POST and omit its output descriptor when success has no body.

## Stream an HTTP body

Use `XrpcBody.bytes("application/vnd.ipld.car")` for a fixed type or `XrpcBody.bytes("image/*")` to accept any image type. An upload takes `input: { body }` with a `Stream` of `Uint8Array` chunks. For a wildcard, add a concrete `contentType` such as `"image/png"`. You can also pass `contentLength` if known. The transport controls whether that header goes on the wire.

Open a download inside `Effect.scoped` to inspect its `contentType` and optional `contentLength` before reading. Consume the body once within that scope. The HTTP attempt closes when reading stops or the owning scope closes.

```ts
import { Xrpc, XrpcBody, XrpcClient } from "@repo/atproto";
import { Effect, Schema, Stream } from "effect";

const getRepo = Xrpc.query("com.atproto.sync.getRepo", {
  params: Schema.Struct({ did: Schema.String }),
  output: XrpcBody.bytes("application/vnd.ipld.car"),
});

const downloadRepo = (
  origin: string,
  did: string,
  writeChunk: (chunk: Uint8Array) => Effect.Effect<void>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;
      const download = yield* xrpc.query(getRepo, { origin, params: { did } });
      yield* Stream.runForEach(download.body, writeChunk);
    }),
  );
```

## Serve a group

Call `XrpcGroup.make` with the shared descriptors. Use `XrpcServer.handlers(group, builder => ...)` to register each handler with `.handle(endpoint, fn)`. A handler receives decoded `params` and `input` where declared. Use `Effect.fail(XrpcServer.error(code))` for a declared failure, and supply its HTTP status in the binding's `errorStatus` map. Provide the handler Layer to `XrpcServer.layer(group)`. The application supplies the Effect router and platform HTTP server.

The compiled example runs a query through those layers using Effect's in-process Web handler.

## Subscribe to an event stream

Supply a `Socket.WebSocketConstructor` such as Effect's global WebSocket Layer alongside the client. Each run opens one socket and closes it when reading stops.

```ts
import { Xrpc, XrpcClient } from "@repo/atproto";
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

const preview = Effect.gen(function* () {
  const xrpc = yield* XrpcClient;
  const stream = xrpc.subscribe(events, {
    origin: "https://events.example.com",
    params: { cursor: 42 },
  });
  yield* stream.pipe(Stream.take(10), Stream.runForEach(Console.log));
}).pipe(Effect.provide(layer));
```

Each message has `_tag` and `payload`. For a sequenced feed, save the sequence after processing the event and pass it unchanged when reopening. The source may replay the saved sequence once on reconnect. Handle `#info` and terminal remote errors before advancing a checkpoint.

To serve a public subscription, register the shared descriptor with `.handle(endpoint, fn)` and return a typed `Stream` from `fn`. A declared error ends the stream with a WebSocket error frame. Run the route on an Effect HTTP adapter that supports WebSocket upgrades.

## Protect an endpoint

Attach `RequireAccount` with `group.middleware(endpoint, RequireAccount)`. Provide `RequireAccount.layer` with your `AccountVerifier` alongside the handlers:

```ts
const Auth = RequireAccount.layer.pipe(Layer.provide(AccountVerifierLive));
const Routes = XrpcServer.layer(ProtectedApi).pipe(
  Layer.provide([Handlers, Auth]),
);
```

The verifier uses the deployment's public origin and audience to authenticate the request metadata. The middleware stops on a challenge before decoding the body, and supplies `CurrentAccount` to handlers on verified requests. Check the account's grants before performing the requested operation. The built-in middleware owns challenge responses and adds the verifier's DPoP nonce to the protected route's rendered response.

## Develop

Complete the [workspace setup](../../README.md#get-started). Run from this directory:

```sh
bun run example       # build and exercise the compiled client and server
bun run dev           # watch and compile src/ into dist/
bun run type-check
bun run test
bun run build
```

Consumers use the compiled `dist/index.js` entry point and need the compatible `effect` peer dependency from `package.json`. Build before importing; the root `bun run dev` watches this package.

Place future public APIs in `src/` and export them from `src/index.ts`. Keep implementation details in `src/internal/` when needed. Use `.js` extensions for relative imports in compiled library code.

Place package tests in `test/`. For source-level tests, import the public entry through `../src/index.js`. Use the package name to check the compiled entry. See the [testing skill](../../.agents/skills/atproto-testing/SKILL.md).

The package remains private while the API is under development. See the [XRPC API design](../../.docs/research/atproto/effect/xrpc-api-design.md) for the proposed public contract and [AT Protocol for frontend engineers](../../.docs/research/atproto/getting-started.md) for the protocol background.
