# @repo/atproto

Private ESM library for shared Effect-based AT Protocol code. Define an XRPC endpoint once and use it with the client and server. The package supports JSON, streaming byte bodies, WebSocket subscriptions, and declared XRPC errors.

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
