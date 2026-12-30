# Core and Bluesky public API review for 0.3.0

**Outcome** — The 0.3.0 changes address findings 1–11. Use `XrpcClient.Client.layer` for HTTP and `XrpcClient.subscribe` directly for sockets. The [0.3.0 design](public-api-design-0.3.0.md) resolves the domain, signing and naming proposals. Use `AtUri.RecordPartsFromString` for record addresses.

### Where to verify the fixes

| Findings | Current contract                                                                                                                        | Regression coverage                                                                                                                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 7, 10 | The HTTP service key and its value are separate types. Socket streams own their lifetime. Session calls retain the sender's error type. | [Packed consumer](../packages/effect-atproto/scripts/check-package.sh), [sessions](../packages/core/test/XrpcClient.test.ts), [sockets](../packages/core/test/XrpcSubscription.test.ts) |
| 2, 3     | Matched routes come from the active request. Shared descriptors require compatible codecs and wire shapes.                              | [Routes](../packages/core/test/XrpcServer.test.ts), [descriptors](../packages/core/test/Xrpc.test.ts)                                                                                   |
| 4, 9     | Collection definitions control the key rule and wire tag. Pagination retains both codec requirements.                                   | [Repository operations](../packages/core/test/Repo.test.ts)                                                                                                                             |
| 5, 8     | DID lookups check the returned account. Both posting paths produce a receipt with the submitted timestamp.                              | [Profile](../packages/bsky/test/Profile.test.ts), [Post](../packages/bsky/test/Post.test.ts)                                                                                            |
| 6, 11    | Callers can distinguish repository recovery decisions and identity lookup failures by reason.                                           | [Signed updates](../packages/core/test/SignedRepo.test.ts), [identity](../packages/core/test/Identity.test.ts)                                                                          |

## Follow-up review of the 24 decisions

The second review found ten issues in the release candidate. The numbering below refers to that review. The [design decisions](public-api-design-0.3.0.md) remain in force.

| Findings | Corrected contract                                                                                                                                        | Regression coverage                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | Downstream libraries can infer and publish an Effect carrying `SignedRepo.Keypair`.                                                                       | [Packed declaration emit under TypeScript 6 and 7](../packages/effect-atproto/scripts/check-package.sh)                                |
| 2, 10    | A record codec requires both wire and decoded fields. Use a single union codec for alternatives.                                                          | [Record factories](../packages/core/test/Repo.test.ts) and [consumer type checks](../packages/effect-atproto/scripts/check-package.sh) |
| 3, 4, 5  | Opening captures the account once. The native layer captures one keypair. Staging captures the write set and verification enforces the 200-operation cap. | [Signing and snapshot tests](../packages/core/test/SignedRepo.test.ts)                                                                 |
| 6, 8     | Link equality compares current bytes with `Bytes.Equivalence`. Native links must return the boolean `true` for self-comparison.                           | [Native link tests](../packages/core/test/LexCbor.test.ts)                                                                             |
| 7, 9     | Batch create and update receipts require record URIs. Bound URI guards check the key's wire shape, with full validation on encode and decode.             | [Receipt and key tests](../packages/core/test/Repo.test.ts)                                                                            |

## Original assessment at 43380960

The reproductions, line numbers and baseline test counts below refer to the reviewed revision.

**Recommendation — fix five contract failures before release.** A program can lose a required service, a handler can see the wrong route, a descriptor can pair a handler with the wrong codec, a bound collection can write a different record type, and a profile lookup can return the wrong account. All five reproduced through public entry points.

The next priority is to preserve information callers need to compose programs and recover from failures. The biggest opportunities are repository verification errors, authenticated posting and parameter encoders used by pagination. Keep the current split between pure descriptors, transport services and app policy.

## Scope and evidence

Reviewed the 12 [core modules](../packages/core/src/index.ts) and both [Bluesky modules](../packages/bsky/src/index.ts) at `43380960`, including the pending minor changes. Checked manifests, built declarations, package tests, the PDS, Relay, AppView and examples. Three independent reviews covered XRPC types, service lifetimes and domain modeling. The findings below distinguish reproduced behavior from proposed designs.

The baseline is the [Effect 4.2.1 guide](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/LLMS.md) and its source at `97bb35b`, the exact peer of both packages. The [earlier declaration audit](public-api-audit.md) documents why concrete operation types and public subpaths matter. Preserve those constraints when changing signatures.

## Five release blockers

Each code block is an independent TypeScript consumer. After building both packages, save a block as an `.mts` file in the workspace and run it with Node.js 24 or later. The examples use local transports and synthetic accounts.

### 1. An unrelated Layer can erase the client requirement

[Client interface](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcClient.ts#L366) · [Service key](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcClient.ts#L492) · [Profile.get](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/bsky/src/Profile.ts#L47)

The method interface doubles as the service identifier. A client with three methods structurally satisfies a one-method interface. [Effect.provide](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Effect.ts#L6447) subtracts matching types with `Exclude`, while the runtime looks up the actual key.

```ts
import { Context, Effect, Layer } from "effect";
import { Profile } from "@effect-atproto/bsky";
import { XrpcClient } from "@effect-atproto/core";

const Reader = Context.Service<Pick<XrpcClient.Client, "query">>("app/Reader");
const reader = Layer.succeed(Reader, { query: () => Effect.die("unused") });
export const program = Profile.get({
  origin: "https://example.com",
  actor: "example.com",
}).pipe(Effect.provide(reader));

console.dir(await Effect.runPromiseExit(program), { depth: 5 });
```

Both compilers emitted `R = never`. The exit contained a defect, `Service not found: effect-atproto/XrpcClient`, before any HTTP request.

**Change** — use a [class-style service key](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Context.ts#L130-L155) as in `Tid.Generator`. Keep the runtime key and `Client.make`. Use `XrpcClient.Client` for the requirement and `XrpcClient.Client["Service"]` for constructed values, including the [Bluesky README](../packages/bsky/README.md). A local class-key prototype made the invalid assignment fail.

**Regression test** — use a separate reader interface in the consumer fixture. Providing it must leave exactly `Client` in `Effect.Services`. Providing the SDK Layer should leave only HTTP for a plain profile request. A held client should still require only the services of the operation.

### 2. The server captures the matched route at the wrong lifetime

[Request services](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcServer.ts#L489) · [Layer construction](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcServer.ts#L782) · [Router-provided services](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http/HttpRouter.ts#L980-L984)

A handler returning `Effect.map(HttpRouter.RouteContext, ctx => ctx.route.path)` makes the routes require `HttpRouter | RouteContext`. The router [sets this value on every request](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http/HttpRouter.ts#L245-L249). Supplying a context for `/unexpected` to satisfy the signature caused a GET to `/xrpc/com.example.demo.get` to return HTTP 200 with `"/unexpected"`.

```ts
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { Xrpc, XrpcServer } from "@effect-atproto/core";

const q = Xrpc.query("com.example.demo.get", {
  output: Xrpc.json(Schema.String),
});
export const routes = XrpcServer.layer(XrpcServer.group("demo", q), (builder) =>
  builder.handle(q, () =>
    Effect.map(HttpRouter.RouteContext, (ctx) => ctx.route.path),
  ),
);
const outer = Layer.succeed(HttpRouter.RouteContext, {
  route: HttpRouter.route("GET", "/unexpected", Effect.die("unused")),
  params: {},
});
const app = HttpRouter.toWebHandler(
  routes.pipe(Layer.provide([HttpServer.layerServices, outer])),
);
try {
  const response = await app.handler(
    new Request("https://example.test/xrpc/" + q.nsid),
  );
  console.log(response.status, await response.text());
} finally {
  await app.dispose();
}
```

**Change** — use `HttpRouter.Provided | CurrentAccount` for the request-owned services. Omit `HttpRouter.RouteContext` from the captured context at runtime too. Keep the protected-handler check and the group’s `AccountVerifier` requirement. Changing only the return annotation leaves the wrong route visible.

**Regression test** — mount two paths, provide a conflicting outer context and check each matched path. Assert the bare Layer requires only the router, plus any actual application services. Repeat with a protected handler and a codec requiring a service.

### 3. A shared descriptor can promise an impossible exchange

[Body constructors](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Xrpc.ts#L88) · [ConcreteOptions](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Xrpc.ts#L310) · [Existing negative tests](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/test/Xrpc.test.ts#L57)

```ts
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { Xrpc, XrpcServer } from "@effect-atproto/core";

const choose = (flag: boolean) => Xrpc.json(flag ? Schema.String : Schema.Int);
const q = Xrpc.query("com.example.demo.get", { output: choose(false) });
const routes = XrpcServer.layer(XrpcServer.group("demo", q), (builder) =>
  builder.handle(q, () => Effect.succeed("abc")),
);
const app = HttpRouter.toWebHandler(
  routes.pipe(Layer.provide(HttpServer.layerServices)),
);
try {
  const response = await app.handler(
    new Request("https://example.test/xrpc/" + q.nsid),
  );
  console.log(response.status);
} finally {
  await app.dispose();
}
```

This compiles. The router returned HTTP 500 with an encoder diagnostic of `Expected number`. The type guard checks the outer field. The uncertainty is inside `Json<S>`. The same construction accepts a wrong procedure input, and a choice between `image/png` and `image/*` lets callers omit a required content type. Both calls failed locally with `XrpcRequestError`. A schema choice inside a single subscription message key also admits the wrong payload.

**Change** — extend the [Types.IsUnion](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Types.ts#L971) check to the nested schema, media type and each message schema at binding. Retain a real `Schema.Union([Schema.String, Schema.Int])`, which can process either value. Keep the ability to choose between complete descriptors, including generic wrappers used by generated code.

There is a second mismatch between what can be defined and what can be served. A query with `params: Schema.Record(Schema.String, Schema.String)` dispatched `{ id: "abc" }` and the SDK router returned 400. [The decoder](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/internal/queryParams.ts#L170) requires a fixed object with supported fields. A scalar `"#event": Schema.String` also type-checks even though [frames require maps](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/internal/eventStream.ts#L71).

**Regression test** — add negative compiler cases for nested choices and an in-process positive round trip for a genuine union. Reject demonstrably unsupported wire shapes at definition or server binding, following the existing descriptor error convention. Check the [encoded AST](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/SchemaAST.ts#L4853) so a scalar domain value encoded as a map still works. Keep data-dependent failures in the request or response channel.

### 4. Custom collection definitions bypass the guarantees of Repo.endpoints

[Definition](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Repo.ts#L474) · [Binding](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Repo.ts#L552) · [Custom codec test](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/test/Repo.test.ts#L716)

```ts
import { Schema } from "effect";
import { Repo, Syntax } from "@effect-atproto/core";

const nsid = "com.example.bound";
const api = Repo.endpoints({
  nsid,
  key: Syntax.RecordKey,
  createKey: Syntax.RecordKey,
  record: Schema.Struct({
    $type: Schema.Literal("com.example.other").transform(nsid),
  }),
});
const wire = Schema.encodeSync(api.putRecord.input.schema)({
  repo: "did:plc:alice",
  collection: nsid,
  rkey: "self",
  record: { $type: nsid },
});
console.log(wire);
```

The encoded `wire.record.$type` was `com.example.other`. Reads also decoded the foreign tag as the bound tag. The constraint checks the decoded type, while the wire check accepts any NSID. A custom `Schema.String` key also allowed `".."`, an invalid NSID reached the delete input, and a weaker `createKey` passed a key rejected on put. A union hidden in `definition.nsid` bypasses the check on the outer definition.

**Change** — give `Lexicon` ownership of collection construction, including a path for custom record codecs. Validate the NSID once, compose the key with `Syntax.RecordKey`, and derive create optionality from one key and a generation policy. Enforce the literal tag on the wire before decoding and after encoding. Keep custom transformations and their service channels. A structural type alone cannot prove two schema instances enforce the same rule.

**Regression test** — reject a foreign tag in both directions, a weak create key, an invalid NSID and a mixed union of literal IDs. Keep a valid transformed field, extensions, asynchronous key checks and the generated-key cases working. Verify emitted `Repo.Endpoint` aliases remain portable.

### 5. Profile.get can return a different account for a DID lookup

[Profile.View and get](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/bsky/src/Profile.ts#L26) · [Comparable check in Post.create](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/bsky/src/Post.ts#L69)

A controlled AppView answered a request for `did:plc:alice` with `{ did: "did:plc:bob", handle: "bob.example.org" }`. The effect succeeded with Bob’s profile. The schema checks the fields independently. A caller using the requested DID as the cache key can now associate the wrong profile with it.

```ts
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Profile } from "@effect-atproto/bsky";
import { XrpcClient } from "@effect-atproto/core";

const profile = Profile.get({
  origin: "https://example.test",
  actor: "did:plc:alice",
}).pipe(
  Effect.provide(XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer))),
  Effect.provideService(FetchHttpClient.Fetch, async () =>
    Response.json({ did: "did:plc:bob", handle: "bob.example.org" }),
  ),
);
console.log(await Effect.runPromise(profile));
```

**Change** — for a DID argument, check exact equality on the response schema with `Schema.makeFilter`. Use the existing `XrpcResponseError` with reason `schema` for mismatch. Keep the reusable `View` schema independent of any request. A handle can change and needs different identity checks. Do not claim that this comparison verifies a handle binding.

**Regression test** — add `packages/bsky/test/Profile.test.ts` covering matching and mismatched DIDs, lookup by handle, omission of viewer fields, invalid input before dispatch and an undeclared remote failure. Keep `UnaryError<never>`. The [pinned getProfile Lexicon](https://github.com/bluesky-social/bsky/blob/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky/actor/getProfile.json) declares no error names. Undeclared failures still belong in E.

## Changes worth making while the API can break

### 6. Let the repository own verification failures

[SignedRepo.RepositoryError](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/SignedRepoErrors.ts#L17) · [Repository.layer](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/SignedRepo.ts#L538) · [Relay classification](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/apps/relay/src/Verify.ts#L33) · [Recovery decisions](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/apps/relay/src/Recovery.ts#L213)

The optional peer currently leaks into application recovery. Relay imports its exception class, examines `cause`, reads the CAR again and checks the signer to distinguish an invalid document from a possible key change. A missing backend is reported as an `open` failure even during Layer acquisition.

Give construction its own `BackendUnavailable` error. Give verification a tagged reason union for a continuity gap, a signature mismatch for the expected DID and invalid data. Retain separate operational failures where classification is uncertain. A signature mismatch alone does not establish a key change. Keep decisions about refreshing identity, retrying and accepting a new head in Relay. [Effect.catchReasons](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/ai-docs/src/01_effect/04_errors/20_reason-errors.ts) then lets consumers recover without the peer.

Test a missing peer during construction, malformed CAR, wrong DID, signature mismatch and discontinuous head through the public Layer. Relay should make the same recovery decisions without inspecting peer classes. Keep `Option` for an absent record and typed conflicts on mutations. A duplicate path within a batch deserves a separate reason from an existing record, since changing a create to an update cannot repair a repeated path.

### 7. Preserve a caller’s session failure and name the bound account

[Session method types](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcClient.ts#L319) · [Session adapter](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcClient.ts#L592) · [OAuth binding](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcClient.ts#L796) · [Statusphere](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/examples/statusphere/Status.ts#L45)

A custom `Session<Expired>` whose sender fails with `Expired` yielded `XrpcSessionTransportError` with `reason: "send"` and that exact cause. The public type exposes `unknown`. Calling `Effect.catchReason("XrpcSessionTransportError", "send", ...)` fails with TS2345 because the reason is a string. Binding also advertises a possible OAuth `"send"` failure even though sending occurs later.

Thread the caller's error type through `SessionClient<E>`, its two named method types and `SessionTransportError<E>`. Use a tagged `Send` reason carrying `E` and separate policy reasons for destination, body, redirect and nonce failures. Preserve the OAuth adapter's sanitized send failure. Narrow binding errors to the failures possible while binding. Export a readonly `XrpcClient.OAuthAccount` success type for the client, DID, origin and scope. Statusphere currently has to spell this as `Effect.Success<ReturnType<typeof XrpcClient.fromOAuthSession>>`.

Test a custom typed failure, rejection while reading token information, a rejected fetch and a missing nonce. Assert that `catchReason` sees the typed send failure and retains the other cases. Keep raw SDK failures opaque where the caller has no typed recovery contract.

### 8. Make the authenticated account usable by Post.create

[Post.create](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/bsky/src/Post.ts#L56) · [Bot session](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/examples/bluesky-bot/session.ts#L62) · [Bot verification](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/examples/bluesky-bot/main.ts#L16)

Providing the bound client from `fromOAuthSession` to `Post.create` fails with TS2741 about missing `subscribe`. There is a deeper mismatch. The ordinary client accepts an explicit origin, while a session owns its destination and supports buffered calls. Simply removing `subscribe` from the required shape would still lose those guarantees.

Make the account a single argument to a session-aware posting operation. Derive the repository from its DID and use the bound procedure directly. For example, `Post.createWithSession(account, { text })` could return an effect with a named `Post.Receipt`, unary and typed session failures, and `R = never` for this closed schema. Retain the explicit-origin path for the bot's distinct app-password transport. Neither path should sign in, refresh, or automatically retry an uncertain write. Bind one account per use or per scoped app Layer.

The bot also rebuilds the private post schema, generates its own timestamp and slices the URI. Expose the limited plain-text record schema and a readonly receipt with `uri`, `cid`, `rkey` and the timestamp actually submitted. Make the subset explicit since other kinds of posts can have empty text. Test the clock default, an explicit timestamp, both transports, two independent accounts, rejection before dispatch and a wrong-repository receipt. Assert the exact success, error and requirements types.

### 9. Keep parameter encoding services through pagination

[Repo.streamRecords](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Repo.ts#L213) · [Decoder test](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/test/Repo.test.ts#L592) · [Schema.Codec](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Schema.ts#L1082)

A custom list descriptor with an encoder requiring `Prefix` worked with `XrpcClient.query`. The same descriptor failed to type-check with `streamRecords` because `Schema.Codec<unknown, unknown>` defaults both service parameters to `never`.

Infer the parameter encoding requirement separately, for example with `Schema.Codec<unknown, unknown, unknown, EncodeR>`. Test that the stream requires exactly `Client | EncodeR | DecodeR`, with `DecodeR` coming from the page output. Exclude the opposite, server-only directions. Keep cursor compatibility, declared codes and `Repo.RepeatedCursor`. [Stream.paginate](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Stream.ts#L1622) already carries these channels.

### 10. Let a subscription run without an HTTP transport

[Client.make](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcClient.ts#L492) · [Subscription requirements](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcTypes.ts#L296) · [AppView wiring](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/apps/appview/src/index.ts#L65)

After providing `XrpcClient.layer`, a plain subscription still requires both `HttpClient` and `Socket.WebSocketConstructor`. [openSubscription](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcClient.ts#L1082) uses only the socket transport. AppView installs Fetch solely to construct the combined client for [its subscription](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/apps/appview/src/AppView.ts#L20).

Prefer a direct `XrpcClient.subscribe` stream with socket and codec requirements. Use the socket constructor for test substitution. If applications must replace the entire subscription interpreter, give that role its own service. Keep a per-run socket and internal scope, and keep sockets out of unary Layers. Test that a socket-only app compiles, that a unary call needs no socket, and that interruption still releases the active reader.

### 11. Make identity failures stable across HTTP clients

[Resolver request](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Identity.ts#L517) · [Relay missing document](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/apps/relay/src/Relay.ts#L135) · [Relay retries](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/apps/relay/src/Relay.ts#L834)

The same mocked 404 produced `document-not-found` with status 404 using Fetch, then `transport` with no status after applying `HttpClient.filterStatusOk`. Relay treats the latter as transient. The [HTTP status failure](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http/HttpClientError.ts#L319-L324) retains the response.

Normalize `StatusCodeError` before mapping other client failures to transport. Require a status on the status reason. Compare filtered and unfiltered clients on 404, 429, 500 and a true connection failure. Keep HTTP and any custom directory lookup at Layer construction. A directory service can supply the closed callback through `Layer.unwrap(Directory.useSync(d => Identity.Resolver.layer({ lookupHandle: d.lookup })))`. This leaves the resolver methods free of directory requirements.

## Proposed channel contracts

Use these as acceptance criteria for consumer type tests. The table uses short names within the owning namespace. A plus sign combines union members. For a Layer, A means the service it provides and R means its construction dependencies.

| Call or Layer                      | A                        | E                                                      | R                                                                                        |
| ---------------------------------- | ------------------------ | ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `Profile.get`                      | `Profile.View`           | `UnaryError<never>`                                    | `Client`                                                                                 |
| `Post.create` with explicit origin | `Post.Receipt`           | `UnaryError<"InvalidSwap">`                            | `Client`                                                                                 |
| Proposed `Post.createWithSession`  | `Post.Receipt`           | Same unary errors + `SessionTransportError<SendError>` | `never`                                                                                  |
| `Repo.streamRecords`               | One decoded record entry | `UnaryError<Code>` + `RepeatedCursor`                  | `Client` + parameter encoding + output decoding                                          |
| `XrpcClient.subscribe`             | `SubscriptionMessage<D>` | `RequestError` + `SubscriptionError<Code>`             | Socket constructor + parameter encoding + message decoding, excluding stream-owned scope |
| `XrpcServer.layer`                 | `never`                  | `never` for valid definitions                          | Router + verifier when protected + application and codec services outside the request    |
| `SignedRepo.Repository.layer`      | `Repository`             | Proposed `BackendUnavailable`                          | `never`                                                                                  |
| `Identity.Resolver.layer()`        | `Resolver`               | `never`                                                | `HttpClient`                                                                             |

For the stream rows, test `Stream.Success`, `Stream.Error` and `Stream.Services` before running the stream. For Layer rows, test `Layer.Success`, `Layer.Error` and `Layer.Services` before supplying the remaining dependencies. Pair exact type assertions with a failing runtime example whenever a type alone cannot establish the guarantee.

## Domain modules and naming

These recommendations are API design choices. Make them after the correctness fixes and measure their effect on inference and declaration size.

| Surface                                                                                                                                                                                                                                                                                         | Recommendation and tradeoff                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Syntax](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Syntax.ts#L131) and [Post.Text](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/bsky/src/Post.ts#L25)           | A CID can be assigned to a TID and an empty string to `Post.Text`. Start with [Schema.brand](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Schema.ts#L5323-L5373) after validation for decoded CIDs, TIDs, record URIs and post text. Keep validating entry points convenient for raw input. Brands preserve encoded and constructor inputs, but [JSON procedure bodies](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcTypes.ts#L110) consume decoded types. Compile real writes before expanding the pattern. |
| [Syntax.AtUri](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Syntax.ts#L255) and [Repo](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Repo.ts#L456)         | Give a record URI one parser and a named parts type. A codec such as `Syntax.RecordUriPartsFromString` can serve Repo, Post and the bot. Keep authority-only and collection URIs valid in the broader schema. Preserve spelling and use the bound key codec for additional checks.                                                                                                                                                                                                                                                                                                                                                           |
| [LexCbor.CidLink](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/LexCbor.ts#L41) and [Car.Archive](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Car.ts#L77) | A decoded link reports version `0 \| 1`, while the schema accepts version 1 and archive roots infer 1. Name the validated native link type once with version 1, raw or DAG-CBOR codec, and digest code 18. Keep broad structural input where an external peer supplies links. Preserve clone restoration and byte views.                                                                                                                                                                                                                                                                                                                     |
| [Lexicon.openUnion](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Lexicon.ts#L146)                                                                                                                                            | The future branch accepts a known tag missing required fields at compile time. Runtime encoding rejects it. Consider branding the validated future tag and use `Schema.is(member)` for narrowing. Preserve unknown fields on round trip. [Schema.toTaggedUnion](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Schema.ts#L6502-L6542) expects literal discriminators and cannot replace this open fallback.                                                                                                                                                                           |
| [SignedRepo.Snapshot](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/SignedRepo.ts#L338)                                                                                                                                       | Use named options for adjacent strings and positional flags, especially `open`, `verify`, `recover` and `listRecords`. Preserve the three head policies of omitted, explicitly empty and pinned. Use a named batch result and [NonEmptyReadonlyArray](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Array.ts#L92) for validated batches. Keep runtime bounds and distinct semantics for single and batch deletes.                                                                                                                                                                    |
| [XrpcServer](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcServer.ts#L447)                                                                                                                                                | Export `XrpcServer.Handler<D, R, BodyR>` and a request type if callers extract handlers. Follow [HttpApiEndpoint.Handler](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/http-api/HttpApiEndpoint.ts#L759). Keep builder internals and `XrpcTypes` private. Check both unary and streaming declaration emit.                                                                                                                                                                                                                                                                          |
| [Identity.resolveHandle](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Identity.ts#L78)                                                                                                                                       | The descriptor asks a provider while `Resolver.resolveHandle` verifies the binding. Prefer `Identity.resolveHandleQuery` if these continue to share a namespace. Keep the stronger operation’s verb. Avoid mechanically suffixing every Repo and Sync descriptor.                                                                                                                                                                                                                                                                                                                                                                            |

## Patterns to retain

- **Success** — keep `Profile.View`, `Syntax` schema/type pairs, `Tid.PartsFromString`, `LexCbor.from`, and discriminated subscription messages. Use `Option` for expected local absence and preserve wire omission versus null. Keep JSON wrappers in Lexicon and native links in LexCbor.
- **Errors** — keep declared and undeclared remote codes, status and retry metadata. `Data.TaggedError` is [yieldable](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/packages/effect/src/Data.ts#L777). Reserve `Schema.TaggedError` for errors needing a schema. Use tagged reasons where variants carry different data or recovery paths. Keep synchronous programmer errors separate from failures of valid requests.
- **Requirements** — preserve [directional codec requirements](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/XrpcTypes.ts#L225), caller-scoped downloads, transport-scoped uploads and stream-owned socket lifetimes. Keep the shared [TID generator](https://github.com/lloydrichards/effect-atproto/blob/4338096040ac12047526332df3b170d1066590c4/packages/core/src/Tid.ts#L128) and lazy optional repository backend. Use [Layer.provide](https://github.com/Effect-TS/effect/blob/97bb35b0d030a3423dd7ddb3517adfe7a1e4592b/ai-docs/src/01_effect/03_services/20_layer-composition.ts) for private dependencies and `provideMerge` only when downstream callers also need the dependency.
- **Names and ownership** — keep root namespaces and matching subpaths, verbs for operations, `fromSession` and `fromOAuthSession` for adapters, `layer` for ordinary construction and `Owner.operation` for traced I/O. Keep pure schemas and descriptors usable without a service. Leave app policy, including retries after an uncertain write, outside the SDK.

## Verification and release order

The root `bun run check` passed. Its workspace type checks used cached results. Both packages also built directly. The package suites passed 306 core tests and one Bluesky test, plus two core loopback tests. Temporary strict NodeNext consumers used the rebuilt package specifiers and emitted declarations with TypeScript 7.1.2 and 6.0.3. Runtime checks used controlled HTTP responses or an in-process router. No live accounts, production writes or published tarballs were used.

1. Fix findings 1–5 with negative consumer tests and public runtime regressions. Require the incorrect programs to fail for the intended reason. Keep valid transformed codecs and serviceful schemas working.
2. Resolve 6–11 before freezing the public signatures. Settle the session error type before the posting API. Update the Relay, AppView, bot and Statusphere with the contracts they consume.
3. Measure the optional domain and naming changes against the [declaration baseline](public-api-audit.md). Extend [the SDK package check](../packages/effect-atproto/scripts/check-package.sh) to exercise a packed Bluesky consumer too. Compile inferred wrappers downstream, including the bound account and receipt. Check that browser-only schema imports still exclude transports and the optional backend.
4. Regenerate the API reference, compile its examples and run the workspace checks, tests, package check and interop suite against the changed contracts. Update the 0.3.0 changesets with the final names and examples. The alpha policy allows removing superseded signatures in the same change.
