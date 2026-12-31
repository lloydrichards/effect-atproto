---
type: Design
title: Agreed Effect XRPC API
description: Shared operation descriptors, an explicit-origin client, and typed server handlers over the same contract.
tags: [atproto, effect, xrpc, api]
sources:
  - id: descriptors
    resource: ../../../../packages/core/src/Xrpc.ts
    title: XRPC operations and body descriptors
  - id: client
    resource: ../../../../packages/core/src/XrpcClient.ts
    title: Client accessors, session binding and typed failures
  - id: server
    resource: ../../../../packages/core/src/XrpcServer.ts
    title: Groups, account verification and route registration
  - id: lexicon
    resource: https://atproto.com/specs/lexicon#query-and-procedure-http-api
    title: Lexicon query, procedure, and subscription definitions
  - id: xrpc
    resource: https://atproto.com/specs/xrpc
    title: XRPC paths, URL parameters, body types, and error envelopes
  - id: integer-range
    resource: https://atproto.com/specs/data-model#data-types
    title: AT Protocol integer range and JavaScript precision guidance
  - id: reference-integer-query
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/lex/lex-schema/src/schema/params.ts#L254-L273
    title: Reference Lexicon schema decodes decimal integer query parameters
  - id: events
    resource: https://atproto.com/specs/event-stream
    title: AT Protocol event-stream connection and framing
  - id: sockets
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/socket/Socket.ts#L889-L962
    title: Effect 4.2.0 WebSocket reader acquisition and buffer behavior
  - id: reference-replay
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/pds/src/sequencer/sequencer.ts#L94-L109
    title: Reference PDS selects sequences strictly greater than the supplied cursor
  - id: graphql
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/graphql/GraphQL.ts#L317
    title: Effect 4.2.0 named GraphQL operation constructors
  - id: schema
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/Schema.ts#L18163-L18256
    title: Effect 4.2.0 string-tree and singleton-array codecs
  - id: schema-defaults
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/Schema.ts#L5974-L6088
    title: Effect 4.2.0 constructor and decoding defaults
  - id: schema-int
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/Schema.ts#L7972-L8026
    title: Effect 4.2.0 Schema.Int validates safe JavaScript integers
  - id: url-params
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/http/UrlParams.ts#L197-L216
    title: Effect 4.2.0 URL serialization emits one pair per array item
  - id: http-api
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/ai-docs/src/51_http-server/10_basics.ts#L12-L54
    title: Effect 4.2.0 HttpApi contract, handlers, and route wiring
  - id: http-api-request
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/http-api/HttpApiEndpoint.ts#L651-L677
    title: Effect 4.2.0 generated HTTP client request fields
  - id: http-api-handler-request
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/http-api/HttpApiEndpoint.ts#L219-L230
    title: Effect 4.2.0 handler request fields
  - id: http-api-error
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/ai-docs/src/51_http-server/fixtures/api/Users.ts#L84-L87
    title: Effect 4.2.0 HttpApi declaration of a typed error with an HTTP status
  - id: rpc
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/test/rpc/RpcSerialization.test.ts#L67-L112
    title: Effect 4.2.0 shared RPC group with Effect and Stream handlers
  - id: scope
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/http/HttpClient.ts#L2103-L2132
    title: Effect 4.2.0 ownership of scoped requests and response bodies
  - id: remote-code
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/packages/effect/src/ai/McpClient.ts#L473-L481
    title: Effect 4.2.0 client recovery by a specific remote protocol code
  - id: auth
    resource: https://github.com/Effect-TS/effect/blob/b16fde22dd9ade441a56c0b05006b171cf3a31a8/ai-docs/src/51_http-server/fixtures/api/Authorization.ts#L16-L36
    title: Effect 4.2.0 middleware declares the current user service
  - id: permissions
    resource: https://atproto.com/specs/permission#repo
    title: Repository permissions by collection and operation
  - id: oauth-nonce
    resource: https://atproto.com/specs/oauth#dpop
    title: AT Protocol OAuth requires nonces on proof-bearing responses
  - id: resource-challenge
    resource: https://www.rfc-editor.org/rfc/rfc9449.html#section-9
    title: DPoP protected-resource nonce challenge
  - id: get-record-server
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/pds/src/api/com/atproto/repo/getRecord.ts#L15-L19
    title: Reference getRecord handler selects InvalidRequest for a missing record
  - id: reference-invalid-request
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/xrpc/src/types.ts#L23-L36
    title: Reference InvalidRequest status is HTTP 400
---

# Agreed Effect XRPC API

The SDK separates the contract (`Xrpc`), calls (`XrpcClient`) and routing (`XrpcServer`). The client calls a descriptor directly. Only a server needs a group to check handler coverage and decide which routes require an account.[^descriptors][^client][^server] The [end-to-end slices](public-xrpc-api.md) implement JSON and byte-body calls, request-local account middleware for unary endpoints, and public subscriptions. The [remaining session questions](../research-questions.md#session-recovery-and-replay) cover retry safety and recovery across workers.

## Shared descriptors and explicit destinations

Use `Xrpc.query`, `Xrpc.procedure`, and `Xrpc.subscription` to build one family of descriptors distinguished by operation kind. A descriptor preserves its literal NSID and concrete Effect schemas so the client and server infer their inputs, results, and schema service requirements from the same values. Callers and handlers work with semantic parameter values such as numbers and booleans. XRPC derives the HTTP URL codec, including repeated keys for arrays, from those schemas.[^lexicon][^graphql][^schema][^xrpc]

```ts
const getRepo = Xrpc.query("com.atproto.sync.getRepo", {
  params: GetRepoParams,
  output: Xrpc.bytes("application/vnd.ipld.car"),
  errors: GetRepoErrorCodes,
});

const createRecord = Xrpc.procedure("com.atproto.repo.createRecord", {
  input: Xrpc.json(CreateRecordInput),
  output: Xrpc.json(CreateRecordResult),
});

const subscribeRepos = Xrpc.subscription("com.atproto.sync.subscribeRepos", {
  params: CursorParams,
  message: {
    "#commit": Commit,
    "#sync": Sync,
    "#identity": Identity,
    "#account": Account,
    "#info": Info,
  },
  errors: ["FutureCursor", "ConsumerTooSlow"],
});
```

Provide `XrpcClient.Client.layer` with an Effect HTTP client. Both `XrpcClient.query` and `XrpcClient.procedure` look up `XrpcClient.Client` at call time. For several calls, retrieve it once with `const client = yield* XrpcClient.Client`. The held value has type `XrpcClient.Client["Service"]`. Run `XrpcClient.subscribe` with a WebSocket constructor. Each operation retains the requirements of the schemas it uses.[^client]

Choose between complete descriptors or use a single schema such as `Schema.Union` that can handle every alternative. A runtime choice between two body codecs cannot guarantee that both ends use the same one. Server routes need statically known URL parameter names and a flat encoding. Subscription payloads must encode to maps.[^descriptors][^server]

The core client takes `origin` on every call and builds the fixed top-level `/xrpc/<nsid>` path. For JSON, empty bodies and buffered uploads, `XrpcClient.fromSession` binds an [OAuth session client](oauth-client-api-design.md#authenticate-at-the-pds) to its verified PDS origin. Generated Lexicons and handwritten definitions should produce the same descriptors.[^xrpc]

### Request fields follow the descriptor

The descriptor controls which request fields exist. A descriptor with a params schema requires `params`, even when every field of that schema is optional. In that case `params: {}` goes through normal XRPC query encoding. A descriptor without a params schema omits the `params` field. Apply the same rule to the procedure's `input` field. Handlers receive the corresponding decoded fields. This follows Effect `HttpApi`, where declaring a query or payload schema requires its enclosing request field and the schema determines which values can be omitted inside it.[^http-api-request][^http-api-handler-request]

```ts
const calls = Effect.gen(function* () {
  yield* XrpcClient.query(getServerInfo, { origin });
  yield* XrpcClient.query(listPosts, { origin, params: {} });
  yield* XrpcClient.procedure(refreshIndex, { origin });
  yield* XrpcClient.procedure(createRecord, { origin, input: record });
});
```

### Query parameter cardinality

Use the declared field schema to interpret repeated URL keys. Reject a repeated scalar key during request decoding, before invoking the handler. For an array field, decode one occurrence as a singleton and repeated occurrences as an array in URL order. Callers pass arrays to the client even when they contain only one element. Effect's `toCodecStringTree` rejects duplicate scalar values from the parsed URL. Its separate `toCodecArrayFromSingle` combinator handles single values on array fields.[^schema][^xrpc]

### Query defaults and empty arrays

Apply a declared default when its field is absent. The client fills in the value before encoding so omission and explicitly passing the default produce the same URL. The server fills it in when decoding an incoming URL that omits the key. Explicit values still go through schema validation, including zero, false, and the empty string. The client can use an Effect schema constructor default to prepare parameters and the server can use a decoding default from the same value.[^schema-defaults][^xrpc]

Reject explicit empty arrays in query parameters. A required array needs at least one item, and an optional array can be omitted or supplied with at least one item. The repeated-key encoding emits zero pairs for an empty array, which would silently turn an explicit value into an omitted filter. A present empty string remains one item when the item schema accepts it. These rules cover URL parameters.[^schema][^url-params][^xrpc]

### Integer query parameters

Callers and handlers use safe JavaScript `number` values for integer query parameters. On input, validate the complete URL-decoded string as ASCII decimal digits with an optional leading minus before converting it. This accepts padded values such as `0042` and accepts `-0` as zero. Reject a plus sign, whitespace, a decimal point, an exponent, base prefixes, and blank values. Apply the same check to each element of an integer query array.[^reference-integer-query][^integer-range]

After conversion, use `Schema.Int` and the field's declared bounds or other constraints. The client applies the same numeric checks before sending and emits canonical decimal digits, with `0` for either JavaScript zero. A present invalid value fails. The default applies only to an absent key.[^schema-int][^xrpc]

## HTTP bodies and event streams

| Operation               | Contract                                                                                                                                                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSON query or procedure | `Xrpc.json(schema)` preserves the schema and the caller gets the decoded value in an `Effect`. An omitted input represents an absent request body. An omitted output succeeds with `void`.                                                                      |
| Byte upload             | `Xrpc.bytes(mediaType)` describes an exact type or wildcard pattern. The core takes a byte stream for a single attempt. A wildcard upload supplies a concrete content type per call and may supply a known length. Sending the length depends on the transport. |
| Byte download           | The opening `Effect` requires a `Scope` and returns the actual content type, optional reported length, and a byte `Stream`. Validate status and media type before handing back the stream. Read or discard the body inside the scope.                           |
| Subscription            | The client returns a `Stream` of decoded messages. Each run opens one WebSocket and owns its cleanup. Callers choose reconnect behavior and resume cursors.                                                                                                     |

An HTTP query can download a CAR and a procedure can upload streamed bytes. A subscription delivers messages over WebSocket.[^xrpc][^events]

### Media types and byte-body lifetime

An exact descriptor supplies the outgoing `Content-Type`. With `image/*` or `*/*`, the caller or handler supplies a concrete `contentType` in its outgoing body. Validate the complete header, then compare type and subtype case-insensitively. Parameters such as `charset` stay in received metadata. Missing, malformed, wildcard, and mismatched headers fail before the SDK hands out the body. An invalid outgoing client body fails with `XrpcClient.RequestError`. An invalid incoming upload returns HTTP 415, and an invalid download header fails the opening call with `XrpcClient.ResponseError` and reason `media-type`. An invalid body returned by a server handler becomes HTTP 500. The optional `contentLength` reports header metadata and the HTTP transport controls whether it sends that header.[^xrpc]

Each core upload runs in one HTTP attempt. Closing that attempt releases the source on the supported streaming transport, including when a server rejects an unfinished upload. A successful download returns headers and a one-shot `Stream` in the caller's scope. The attempt closes when reading completes, fails, stops early, or is interrupted. Closing the caller's scope releases an unread download. A response stream returned by a server handler runs with the request's scope and services, including `XrpcServer.CurrentAccount` for a protected endpoint. Failures after the response opens flow through the body stream.[^scope]

See the [streaming comparison](xrpc-streaming.md) for the transport experiments and the [byte-body implementation](public-xrpc-api.md#streaming-http-bodies) for the in-process checks.

```ts
const saveRepo = Effect.scoped(
  Effect.gen(function* () {
    const download = yield* XrpcClient.query(getRepo, {
      origin: pds,
      params: { did },
    });
    yield* Stream.runForEach(download.body, writeChunk);
  }),
);
```

### Subscription messages and socket lifetime

The descriptor maps wire fragments such as `#commit` to payload schemas. `XrpcClient.subscribe(descriptor, { origin, params })` returns a `Stream` of `{ _tag, payload }`, where `_tag` selects the payload type. Each binary WebSocket message contains two DRISL-CBOR maps in order. The header selects the operation and schema, and the second map is the payload. Ignore valid frames with unknown operations or message tags. Malformed framing and invalid known payloads fail the attempt. Error frames preserve their declared or undeclared remote code and terminate the stream.[^events]

Each run opens one socket. Closing the stream scope releases it, including after early consumption or interruption during the handshake or a pending read. A peer close is a typed `Closed` reason with its code, including code 1000. Bounded buffering uses Effect's socket reader and surfaces overflow as a read failure if the runtime cannot pause the source. The public server registers a handler with `.handle(descriptor, fn)` and takes a message `Stream`. It writes declared failures as terminal error frames and interrupts waiting handlers on peer disconnect. An upgrade-capable HTTP runtime supplies the server socket.[^events][^sockets]

### Resume from application progress

The consumer saves the highest sequence it has successfully processed for the source hostname and endpoint. Reopen with that exact value in `params.cursor`. The protocol permits inclusive replay and the reference PDS may start after the saved sequence. Skip a matching first sequenced event once and enforce increasing sequence values afterward. Arbitrary gaps in sequence numbers are valid. Omit the cursor to start live, or send `0` to ask for retained history. An `OutdatedCursor` info message reports lost history, and a `FutureCursor` error ends the attempt. The application decides how to recover and loads its checkpoint again for each retry.[^events][^reference-replay]

The [subscription implementation](public-xrpc-api.md#websocket-subscriptions) records the in-process checks.

## Typed failures

- `XrpcClient.UnaryError` covers `RequestError`, `TransportError`, `ResponseError` and `RemoteError`. The classes retain their XRPC error tags, so `Effect.catchTag("XrpcRemoteError", ...)` still matches a remote failure.[^client] A remote failure comes from a valid XRPC error envelope. A malformed or non-JSON error response uses the response error and retains its HTTP metadata.
- A session call can also fail with `XrpcClient.SessionTransportError<E>`. Use `Effect.catchReason("XrpcSessionTransportError", "Send", ...)` to recover the adapter failure of type `E` from `reason.cause`. A missing response nonce does not establish whether a write succeeded.[^client]
- Use `XrpcClient.RemoteError` with `Declared` and `Undeclared` reasons. The declared code is inferred from the descriptor. The undeclared branch preserves the original server code. Use `Effect.catchIf` for one code and `Effect.catchReason` for a whole reason. Preserve the observed HTTP status and raw `Retry-After` when present. Server bindings choose HTTP status for their errors because Lexicon declares names without assigning statuses.
- The download-opening `Effect` reports failures up to exposing the response. A later byte-read failure goes through the body stream. A subscription reports invalid requests as `XrpcClient.RequestError` and socket, frame and remote failures as `XrpcClient.SubscriptionError` through its stream.[^client] An error frame carries the remote name and message. HTTP metadata comes from an HTTP response where the adapter exposes it. Fiber interruption uses Effect's interruption semantics.

The [buffered comparison](xrpc-client.md) covers distinct codes sharing one status, unknown JSON names, and plain-text proxy failures. Effect's MCP client uses a predicate to recover from one protocol code alongside transport context.[^lexicon][^xrpc][^events][^remote-code]

## Server contract, handlers, and routes

Use `XrpcServer.Request<D>` and `XrpcServer.Handler<D, R, BodyR>` for extracted handlers. The router supplies `HttpRouter.Provided` for each request, including the current route. Protected handlers receive `CurrentAccount` from the verifier. The group Layer captures application dependencies and requires the verifier for protected endpoints.[^server]

Build a group with `XrpcServer.group` for each deployed service. Use `XrpcServer.layer(group, build)` to register the handlers and mount the routes on Effect's `HttpRouter`. Each application mounts a single group per Layer, so a checked `.handle(descriptor, fn)` chain can declare all handler dependencies directly.[^server] Require a handler for each declared operation and reject duplicate NSIDs on one router. A PDS and Relay can implement the same subscription descriptor on their own origins.[^http-api][^rpc][^xrpc]

```ts
// Server group
const PdsApi = XrpcServer.group(
  "pds",
  getRepo,
  createRecord,
  subscribeRepos,
).requireAccount(createRecord);

// Server implementation
const PdsRoutes = XrpcServer.layer(PdsApi, (handlers) =>
  handlers
    .handle(getRepo, serveCar, { errorStatus: getRepoStatuses })
    .handle(createRecord, createAuthorizedRecord)
    .handle(subscribeRepos, serveRepoEvents),
).pipe(Layer.provide(PdsServices));
```

Handlers receive decoded parameters and input. HTTP handlers return an `Effect` with the declared value or body, and subscription handlers return a typed event `Stream`. The adapter encodes output and keeps the required context and scope alive through body or socket consumption.[^http-api][^rpc][^scope]

### Protected unary endpoints

Call `.requireAccount(endpoint)` with the same query or procedure object registered in the group. Pass the returned group to `XrpcServer.layer`. The original group keeps its policy. Only protected groups require the application to supply `XrpcServer.AccountVerifier` to `XrpcServer.layer`.[^server] The verifier receives the HTTP method, request target, and headers. It uses the deployment's trusted public origin and expected audience when checking the credentials. After verification, middleware provides `XrpcServer.CurrentAccount` with the verified DID and granted scopes to that request. A handler checks those grants against the decoded repo, collection, and operation before mutation.[^auth][^permissions]

Resolve the account requirement for each endpoint before combining the group's Layer dependencies. A handler or codec that requires `XrpcServer.CurrentAccount` on a public endpoint fails the handler registration type check, including when a sibling endpoint is protected. Request decoding, the handler, and response encoding share the current request's verified account. Deployment Layers supply ordinary services such as storage and the verifier.[^http-api][^rpc]

Authenticate before consuming the request body or invoking the handler. A nonce challenge returns HTTP 401 and JSON `{ "error": "use_dpop_nonce" }` with `WWW-Authenticate: DPoP error="use_dpop_nonce"` and `DPoP-Nonce`. The middleware also maps missing credentials and invalid tokens to 401 challenges. A verifier outage returns a generic 500. These responses use middleware mappings. Handler errors continue to use their endpoint's `errorStatus` binding.[^resource-challenge][^xrpc]

After verification succeeds, add the verifier's nonce to the rendered response. This covers success, request decoding failures, and declared endpoint errors. Responses carrying a nonce use `Cache-Control: no-store`. The [OAuth design](oauth-client-api-design.md) covers how the session client uses the HTTP headers to recognize a challenge.[^oauth-nonce][^resource-challenge]

### Declared handler errors

A unary handler uses `Effect.fail` with an `XrpcServer.error(code, { message })` value. The message is optional. The shared descriptor supplies the set of allowed error names, and the handler registration checks the literal code against that set. Translate a storage or application failure into a declared error at the handler boundary. This follows Effect `HttpApi` and RPC, where the contract declares the permitted errors and the handler produces a typed failure.[^http-api-error][^rpc]

The server's `.handle` binding supplies an `errorStatus` map. Require one explicit 4xx or 5xx status for each declared code on a unary endpoint. Reject extra codes and missing mappings. Handlers for endpoints with no declared errors use the two-argument form. Effect `HttpApi` annotates its HTTP error schema with a status. Lexicon describes error names independently of HTTP status, so XRPC binds status with the server handler. The router writes that status and encodes the failure as an XRPC JSON object with `error` and an optional `message`.[^http-api-error][^lexicon][^xrpc]

```ts
handlers.handle(
  getRecord,
  ({ params }) =>
    readRecord(params).pipe(
      Effect.catchTag("MissingRecord", () =>
        Effect.fail(
          XrpcServer.error("RecordNotFound", { message: "Record missing" }),
        ),
      ),
    ),
  { errorStatus: { RecordNotFound: 400 } },
);
```

Here `getRecord` declares `RecordNotFound`. The reference PDS also uses HTTP 400 for this code. The handler can compose independently of that choice, and the client preserves the status it observes. The status map covers unary responses. A declared error sent after a subscription has upgraded travels in an error frame.[^get-record-server][^reference-invalid-request][^events]

[^descriptors]: Shared JSON, byte and operation descriptors.

[^client]: Service requirements, typed errors and verified-origin session calls.

[^server]: Immutable account policy, descriptor identity and verifier requirements.

[^lexicon]: Lexicon definitions for queries, procedures, and subscriptions.

[^xrpc]: XRPC endpoint, body, authentication, and error conventions.

[^integer-range]: The data model supports signed 64-bit integers and recommends JavaScript-compatible precision.

[^reference-integer-query]: The reference schema-based query parser checks decimal spelling before numeric conversion.

[^events]: Event-stream connection, framing, and cursor semantics.

[^sockets]: Effect WebSocket reader acquisition, buffering, and cleanup.

[^reference-replay]: The reference PDS event range uses an exclusive lower bound.

[^graphql]: Named GraphQL constructors over a shared operation model.

[^schema]: `toCodecStringTree` and `toCodecArrayFromSingle` in Effect 4.2.0.

[^schema-defaults]: `withConstructorDefault` fills missing values during construction and `withDecodingDefaultKey` fills missing keys during decoding.

[^schema-int]: `Schema.Int` checks `Number.isSafeInteger`.

[^url-params]: `UrlParams.fromInput` emits one pair per array item and skips omitted values.

[^http-api]: HttpApi contract, handler layers, and route assembly in Effect 4.2.0.

[^http-api-request]: `ClientRequest` adds required fields for declared schemas, independently of the schema fields' optionality.

[^http-api-handler-request]: `RequestFromParts` supplies the decoded query or payload when the endpoint declares it.

[^http-api-error]: The users fixture declares `UserNotFound` with a 404 status annotation on its HttpApi endpoint.

[^rpc]: One RPC group used for handler layers, typed calls, and streams.

[^get-record-server]: The reference `getRecord` handler raises `InvalidRequestError` with the custom code `RecordNotFound`.

[^reference-invalid-request]: The reference response enum assigns 400 to `InvalidRequest`.

[^scope]: `HttpClient.withScope` owns the lifetime of the open HTTP body.

[^remote-code]: MCP recovery using `Effect.catchIf` with a remote error code.

[^auth]: HttpApi middleware declares a request-local user service.

[^permissions]: The repo permission can constrain collection and action.

[^oauth-nonce]: The OAuth profile requires a nonce response header when the request carried a DPoP proof.

[^resource-challenge]: RFC 9449 defines the protected-resource challenge status and headers and advises against caching nonce-bearing responses.
