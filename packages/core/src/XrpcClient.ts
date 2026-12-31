/**
 * Call XRPC endpoints with {@link query}, {@link procedure} and {@link subscribe}.
 * Provide {@link Client.layer} for HTTP calls and a WebSocket constructor for streams.
 * Bind an existing OAuth session to its PDS with {@link fromOAuthSession}.
 *
 * Use {@link Xrpc.query} for GET, {@link Xrpc.procedure} for POST, and
 * {@link Xrpc.subscription} for WebSocket events. The SDK also includes
 * descriptors for common identity, repository, and sync operations.
 *
 * ## Quickstart
 *
 * **Example** (Look up a handle on the public Bluesky AppView)
 *
 * ```ts
 * import { Console, Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { Identity, XrpcClient } from "effect-atproto";
 *
 * const layer = XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer));
 *
 * const lookup = Effect.gen(function* () {
 *   const { did } = yield* XrpcClient.query(Identity.resolveHandleQuery, {
 *     origin: "https://public.api.bsky.app",
 *     params: { handle: "bsky.app" },
 *   });
 *   yield* Console.log(did);
 * });
 *
 * await Effect.runPromise(lookup.pipe(Effect.provide(layer)));
 * ```
 */

import {
  Array as Arr,
  Clock,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Record as Rec,
  Result,
  References,
  Schema,
  Scope,
  Stream,
  String as Text,
} from "effect";
import {
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
  UrlParams,
} from "effect/http";
import { Socket } from "effect/socket";
import { Did } from "./Syntax.js";
import type * as Xrpc from "./Xrpc.js";
import type * as Call from "./XrpcTypes.js";
import {
  matchContentType,
  uploadBytes,
  reportedContentLength,
} from "./internal/bytes.js";
import {
  decodeErrorEnvelope,
  isMessageTag,
  maxFrameBytes,
  readFrame,
} from "./internal/eventStream.js";
import { encodeParams } from "./internal/queryParams.js";
import { client as sessionClient } from "./internal/xrpcSession.js";
import {
  type UnaryEndpoint,
  type SubscriptionEndpoint,
  isNsid,
  jsonMediaType,
  path,
  responseMediaType,
} from "./internal/xrpc.js";

/**
 * The client rejected the request before sending it. The `reason` identifies
 * the invalid origin, endpoint NSID, URL parameters, or request body.
 * Check `message` and the optional `cause` for details.
 */
export class RequestError extends Data.TaggedError("XrpcRequestError")<{
  readonly nsid: string;
  readonly reason: "origin" | "nsid" | "params" | "input";
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * The HTTP client failed to obtain a response. The `cause` contains the
 * transport failure. Before you retry a write, check whether the server
 * already applied it.
 */
export class TransportError extends Data.TaggedError("XrpcTransportError")<{
  readonly nsid: string;
  readonly cause: unknown;
}> {}

interface ResponseDetails {
  readonly nsid: string;
  readonly status: number;
  readonly retryAfter: Option.Option<string>;
}

type RemoteReason<Code extends string> = Data.TaggedEnum<{
  Declared: { readonly code: Code; readonly message: Option.Option<string> };
  Undeclared: {
    readonly code: string;
    readonly message: Option.Option<string>;
  };
}>;

const remoteReasons = Data.taggedEnum<RemoteReason<string>>();

/**
 * The server returned an XRPC error with a non-2xx HTTP status.
 * The `reason.code` field preserves the server's error name.
 *
 * **Details**
 *
 * When the descriptor lists the code in `errors`, `reason._tag` is
 * `Declared`. Other codes have the tag `Undeclared`. Both branches carry
 * an optional `reason.message`. An absent message yields `Option.none()`,
 * while an empty message yields `Option.some("")`.
 *
 * The `status` and raw `retryAfter` header apply to either branch. A
 * malformed error response produces a {@link ResponseError}.
 *
 * **Example** (Treat only a missing handle as an empty result)
 *
 * ```ts
 * import { Effect, Option } from "effect";
 * import { Identity, type Syntax, XrpcClient } from "effect-atproto";
 *
 * const findDid = (handle: Syntax.Handle) =>
 *   XrpcClient.query(Identity.resolveHandleQuery, {
 *     origin: "https://public.api.bsky.app",
 *     params: { handle },
 *   }).pipe(
 *     Effect.map(({ did }) => Option.some(did)),
 *     Effect.catchTag("XrpcRemoteError", (error) => {
 *       const { reason } = error;
 *       if (reason._tag === "Declared" && reason.code === "HandleNotFound") {
 *         return Effect.succeedNone;
 *       }
 *       return Effect.fail(error);
 *     }),
 *   );
 * ```
 */
export class RemoteError<Code extends string = string> extends Data.TaggedError(
  "XrpcRemoteError",
)<ResponseDetails & { readonly reason: RemoteReason<Code> }> {}

/**
 * The client received a response it could not decode. Inspect `status`,
 * `mediaType`, and `reason` to identify the failure.
 *
 * - `error-envelope` means a non-2xx response lacked a valid XRPC error.
 * - `media-type` means the success response had a missing or unexpected content type.
 * - `body` covers read failures, invalid JSON, and unexpected or reused bodies.
 * - `schema` means the decoded JSON failed the endpoint's output schema.
 */
export class ResponseError extends Data.TaggedError("XrpcResponseError")<
  ResponseDetails & {
    readonly reason: "error-envelope" | "media-type" | "body" | "schema";
    readonly mediaType: Option.Option<string>;
    readonly cause?: unknown;
  }
> {}

/**
 * Failures from an XRPC query or procedure. Match the error's `_tag` to
 * distinguish request validation, transport failure, a server error, and
 * response decoding. `Code` narrows the declared codes in {@link RemoteError}.
 */
export type UnaryError<Code extends string = string> =
  | RequestError
  | TransportError
  | RemoteError<Code>
  | ResponseError;

type SubscriptionReason<Code extends string> = Data.TaggedEnum<{
  Open: { readonly cause: unknown };
  Read: { readonly cause: unknown };
  Frame: { readonly cause: unknown };
  Closed: {
    readonly code: number;
    readonly closeReason: Option.Option<string>;
  };
  Message: { readonly type: string; readonly cause: unknown };
  Remote: { readonly error: RemoteReason<Code> };
}>;

const subscriptionReasons = Data.taggedEnum<SubscriptionReason<string>>();

/**
 * A WebSocket subscription failed. The `reason._tag` field distinguishes
 * connection failures (`Open`, `Read`, `Closed`) from invalid frames (`Frame`),
 * invalid payloads (`Message`), and XRPC error frames (`Remote`).
 *
 * **Details**
 *
 * `Closed` includes the close code and an optional close reason. For
 * `Message`, `reason.type` identifies the message schema that rejected
 * the payload. For `Remote`, `reason.error` carries the server's code and
 * optional message, with the same tags as {@link RemoteError}.
 */
export class SubscriptionError<
  Code extends string = string,
> extends Data.TaggedError("XrpcSubscriptionError")<{
  readonly nsid: string;
  readonly reason: SubscriptionReason<Code>;
}> {}

function endpointUrl(nsid: string, origin: string) {
  return Schema.decodeEffect(Schema.URLFromString)(origin).pipe(
    Effect.mapError(
      (cause) =>
        new RequestError({
          nsid,
          reason: "origin",
          message: "Expected an absolute HTTP(S) origin.",
          cause,
        }),
    ),
    Effect.flatMap((url) => {
      if (
        (url.protocol !== "https:" && url.protocol !== "http:") ||
        url.href !== `${url.origin}/`
      ) {
        return Effect.fail(
          new RequestError({
            nsid,
            reason: "origin",
            message:
              "Expected an HTTP(S) origin with no credentials, path, query, or fragment.",
          }),
        );
      }

      if (!isNsid(nsid)) {
        return Effect.fail(
          new RequestError({
            nsid,
            reason: "nsid",
            message: "Expected a Lexicon NSID.",
          }),
        );
      }

      url.pathname = path(nsid);

      return Effect.succeed(url);
    }),
  );
}

function endpointParams<P extends Schema.Top>(
  endpoint: { readonly nsid: string; readonly params?: P },
  value: NoInfer<P["~type.make.in"]>,
) {
  return endpoint.params
    ? encodeParams(endpoint.params, value).pipe(
        Effect.mapError(
          (cause) =>
            new RequestError({
              nsid: endpoint.nsid,
              reason: "params",
              message: "Invalid XRPC URL parameters.",
              cause,
            }),
        ),
      )
    : Effect.undefined;
}

/**
 * The type of {@link Client.query}. Use {@link query} in an Effect
 * operation to require the client and the endpoint's schema services.
 */
export type Query = <D extends Xrpc.Query>(
  endpoint: D,
  options: Call.Query<D>["options"],
) => Call.Query<D>["result"];

/**
 * The type of {@link Client.procedure}. The descriptor determines the
 * request and response bodies. For a streaming upload, the returned effect
 * also requires the services used by the stream.
 */
export type Procedure = <D extends Xrpc.Procedure, R = never>(
  endpoint: D,
  options: Call.Procedure<D, R>["options"],
) => Call.Procedure<D, R>["result"];

/**
 * The type of {@link subscribe}. Running the stream requires a
 * WebSocket constructor and the services used by the endpoint schemas.
 * Each run opens its own connection.
 */
export type Subscribe = <D extends Xrpc.Subscription>(
  endpoint: D,
  options: Call.Subscription<D>["options"],
) => Call.Subscription<D>["result"];

/**
 * Select a service proxy and labelers for one authenticated XRPC call.
 * The request still goes to the session's PDS. Supply the service fragment
 * without its leading `#`. Duplicate labelers share one entry and any
 * request for redaction wins.
 *
 * **Example** (Route a request through the account's PDS)
 *
 * ```ts
 * import { XrpcClient } from "effect-atproto";
 *
 * const routing = {
 *   proxy: { did: "did:web:api.bsky.app", service: "bsky_appview" },
 *   labelers: [{ did: "did:web:mod.example.com", redact: true }],
 * } satisfies XrpcClient.SessionRouting;
 * ```
 */
export const SessionRouting = Schema.Struct({
  proxy: Schema.optionalKey(
    Schema.Struct({
      did: Did,
      service: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._~-]+$/)),
    }),
  ),
  labelers: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ did: Did, redact: Schema.optionalKey(Schema.Boolean) }),
    ),
  ),
});

/**
 * Proxy and labeler selections validated by {@link SessionRouting}.
 */
export type SessionRouting = typeof SessionRouting.Type;

const validRouting = Schema.is(SessionRouting);
const sessionReasons = Data.taggedEnum<SessionReason<never>>();

/**
 * The type of {@link SessionClient.query}. The session supplies the
 * PDS origin. Queries can return JSON or an empty response and can fail
 * with a {@link SessionTransportError}.
 */
export type SessionQuery<E = unknown> = <D extends BufferedQuery>(
  endpoint: D,
  options: Call.Query<D>["sessionOptions"],
) => Call.Query<D, SessionTransportError<E>>["result"];

/**
 * The type of {@link SessionClient.procedure}. The session supplies
 * the PDS origin. Upload bytes with a `Uint8Array` so the session can
 * replay the request. Use {@link Procedure} for streams.
 */
export type SessionProcedure<E = unknown> = <D extends BufferedProcedure>(
  endpoint: D,
  options: Call.Procedure<D>["sessionOptions"],
) => Call.Procedure<D, never, SessionTransportError<E>>["result"];

type SessionReason<E> = Data.TaggedEnum<{
  Destination: object;
  InvalidRouting: object;
  RequestBody: object;
  Send: { readonly cause: E };
  Redirect: object;
  MissingNonce: object;
}>;

/**
 * A session request failed before XRPC could decode the response. Catch
 * `XrpcSessionTransportError` on the session query or procedure and
 * inspect `reason` to decide how to recover.
 *
 * **Details**
 *
 * `Destination`, `InvalidRouting` and `RequestBody` indicate a rejected request.
 * `Send` carries the adapter failure in `reason.cause`. Use
 * `Effect.catchReason("XrpcSessionTransportError", "Send", ...)` to
 * recover from that failure. A redirected response produces `Redirect`.
 * A response without a nonempty `DPoP-Nonce` header produces `MissingNonce`.
 */
export class SessionTransportError<E = unknown> extends Data.TaggedError(
  "XrpcSessionTransportError",
)<{
  readonly reason: SessionReason<E>;
}> {}

/**
 * Send HTTP queries and procedures using the transport captured by
 * {@link Client.layer}. Use `Client["Service"]` for a held client. Each call
 * also requires any services used by its endpoint schemas. Use the
 * {@link Query} and {@link Procedure} types for extracted methods.
 *
 * Pass an HTTP or HTTPS origin without credentials, a path, a query,
 * or a fragment. The client builds the endpoint URL from the descriptor's
 * NSID. Use {@link subscribe} separately for WebSocket events.
 *
 * @effect-expect-leaking Extract<Field<D, "params">, Top>["EncodingServices"]
 */
export class Client extends Context.Service<
  Client,
  {
    /**
     * Send a GET request and decode the result with the query's output schema.
     * Pass `params` when the descriptor defines a parameter schema.
     *
     * **Details**
     *
     * A JSON response yields the decoded value. A query without an output
     * descriptor expects an empty body and returns `void`. For byte responses,
     * the client returns the content type, optional content length, and a stream.
     *
     * **Gotchas**
     *
     * Open and consume a byte response in the same scope. The body can be read
     * only once. Reading it again or after the scope closes fails with
     * {@link ResponseError}.
     *
     * **Example** (Count downloaded bytes without buffering the blob)
     *
     * ```ts
     * import { Effect, Stream } from "effect";
     * import { Sync, type Syntax, XrpcClient } from "effect-atproto";
     *
     * const blobSize = (origin: string, did: Syntax.Did, cid: Syntax.Cid) =>
     *   Effect.gen(function* () {
     *     const client = yield* XrpcClient.Client;
     *     const blob = yield* client.query(Sync.getBlob, {
     *       origin,
     *       params: { did, cid },
     *     });
     *     return yield* Stream.runFold(
     *       blob.body,
     *       () => 0,
     *       (size, chunk) => size + chunk.byteLength,
     *     );
     *   }).pipe(Effect.scoped);
     * ```
     */
    readonly query: Query;

    /**
     * Send a POST request. Pass the request body as `input` and any URL
     * parameters as `params`. Omit each field if the descriptor omits its schema.
     *
     * **Details**
     *
     * For {@link Xrpc.json}, the client encodes the value with the input
     * schema. For {@link Xrpc.bytes}, pass a `Uint8Array` or stream of chunks in
     * `input.body`. A wildcard media type requires a concrete `input.contentType`.
     * For streams, the optional `input.contentLength` gives the byte count.
     *
     * **Gotchas**
     *
     * The transport scopes a byte upload for one attempt. Supply any other
     * services the stream requires. A byte response needs its own caller scope.
     *
     * **Example** (Send text to a custom word count endpoint)
     *
     * ```ts
     * import { Schema } from "effect";
     * import { Xrpc, XrpcClient } from "effect-atproto";
     *
     * const countWords = Xrpc.procedure("com.example.text.countWords", {
     *   input: Xrpc.json(Schema.Struct({ text: Schema.String })),
     *   output: Xrpc.json(Schema.Struct({ count: Schema.Int })),
     * });
     *
     * const count = (origin: string, text: string) =>
     *   XrpcClient.Client.use((client) =>
     *     client.procedure(countWords, { origin, input: { text } }),
     *   );
     * ```
     */
    readonly procedure: Procedure;
  }
>()("effect-atproto/XrpcClient", {
  make: Effect.map(HttpClient.HttpClient, unaryOperations),
}) {
  /**
   * Build the client with an Effect HTTP transport. The transport must return
   * non-2xx responses so the client can decode {@link RemoteError}.
   *
   * **Example** (Provide HTTP and WebSocket support in a single layer)
   *
   * ```ts
   * import { Layer } from "effect";
   * import { FetchHttpClient } from "effect/http";
   * import { Socket } from "effect/socket";
   * import { XrpcClient } from "effect-atproto";
   *
   * const clientLayer = Layer.merge(
   *   XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer)),
   *   Socket.layerWebSocketConstructorGlobal,
   * );
   * ```
   */
  static readonly layer = Layer.effect(this, this.make);
}

/**
 * Send a GET using the {@link Client} service. Pass `origin` and, when
 * the descriptor declares a parameter schema, `params`. Consume a byte
 * response within the scope that opened it.
 */
export function query<D extends Xrpc.Query>(
  endpoint: D,
  options: Call.Query<D>["options"],
): Call.Query<D, never, Client>["result"] {
  return Client.use((client) => client.query(endpoint, options));
}

/**
 * Send a POST using the {@link Client} service. Pass `origin` and any
 * `input` and `params` the descriptor declares. Provide the services
 * needed by an upload stream at the call site.
 */
export function procedure<D extends Xrpc.Procedure, R = never>(
  endpoint: D,
  options: Call.Procedure<D, R>["options"],
): Call.Procedure<D, R, never, Client>["result"] {
  return Client.use((client) => client.procedure(endpoint, options));
}

/**
 * Stream decoded events from a WebSocket endpoint. Supply a WebSocket
 * constructor. The stream converts an HTTP origin to `ws:` and an HTTPS
 * origin to `wss:`.
 *
 * **Details**
 *
 * Each run opens a connection and closes it when consumption stops.
 * The stream scopes parameter encoding and message decoding. Each event's
 * `_tag` selects its `payload` type. Unknown message tags are skipped.
 * The optional `traceFrame` callback selects a parent span for a decoded event.
 *
 * **Gotchas**
 *
 * To resume an endpoint that supports replay, pass the saved cursor in
 * `params` when you create the next stream. Running the same stream again
 * reuses its original parameters.
 *
 * **Example** (Read one repository event and close the socket)
 *
 * ```ts
 * import { Effect, Stream } from "effect";
 * import { Socket } from "effect/socket";
 * import { Sync, XrpcClient } from "effect-atproto";
 *
 * const firstEvent = Effect.gen(function* () {
 *   const events = XrpcClient.subscribe(Sync.subscribeRepos, {
 *     origin: "https://bsky.network",
 *     params: {},
 *   });
 *   return yield* Stream.runHead(events);
 * }).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));
 * ```
 */
export const subscribe: Subscribe = openSubscription;

type BufferedQuery = Xrpc.Query<
  string,
  Xrpc.QueryOptions & { readonly output?: Xrpc.Json<Schema.Top> }
>;

type BufferedProcedure = Xrpc.Procedure<
  string,
  Xrpc.ProcedureOptions & {
    readonly output?: Xrpc.Json<Schema.Top>;
  }
>;

/**
 * An established OAuth session's PDS origin and request transport.
 * The application supplies both values after sign-in.
 *
 * **Details**
 *
 * `send` receives an absolute URL, method, headers, abort signal and any
 * encoded body. It must honor cancellation and the redirect policy, add
 * DPoP credentials for that request and return the final HTTP response.
 * The transport owns refresh and any replay. Use {@link subscribe} for
 * subscriptions and the {@link Client} service for streaming bodies.
 *
 * **Gotchas**
 *
 * Return HTTP error responses with their headers and body intact so XRPC
 * can decode them. A failure in the Effect error channel becomes a
 * {@link SessionTransportError} with reason `Send`. Its `reason.cause` holds
 * the failure supplied by the adapter.
 */
export interface Session<E> {
  readonly origin: string;
  readonly send: (url: string, init: RequestInit) => Effect.Effect<Response, E>;
}

/**
 * An authenticated client for buffered queries and procedures.
 * Each call uses the session's origin. The descriptor determines
 * the parameters, input, result and any schema dependencies.
 * Catch `XrpcSessionTransportError` to handle adapter failures separately
 * from {@link UnaryError}.
 *
 * Provide the session client for the duration of the signed-in action.
 * Its {@link SessionQuery} and {@link SessionProcedure} methods always
 * use the verified PDS origin.
 *
 * **Example** (Send a preference to a custom endpoint)
 *
 * ```ts
 * import { Context, Schema } from "effect";
 * import { Xrpc, type XrpcClient } from "effect-atproto";
 *
 * class Account extends Context.Service<Account, XrpcClient.SessionClient>()("settings/Account") {}
 * const setTheme = Xrpc.procedure("com.example.settings.setTheme", {
 *   input: Xrpc.json(Schema.Struct({ dark: Schema.Boolean })),
 * });
 *
 * const saveTheme = (dark: boolean) =>
 *   Account.use((account) => account.procedure(setTheme, { input: { dark } }));
 * ```
 */
export interface SessionClient<E = unknown> {
  /**
   * Send a GET to the session's PDS. Pass `params` for a query with a
   * parameter schema. Use `routing` to select a proxy or labelers for this call.
   */
  readonly query: SessionQuery<E>;

  /**
   * Send a POST to the session's PDS. Pass the decoded value as `input`
   * when the descriptor declares a JSON body. The schema encodes it before
   * the transport receives the request. For byte uploads, use a
   * `Uint8Array` in `input.body`. A session rejects streams before sending.
   * Use `routing` to select a proxy or labelers for this call.
   */
  readonly procedure: SessionProcedure<E>;
}

/**
 * The session's PDS URL failed the origin check. {@link fromSession} fails
 * with `XrpcSessionOriginError` before calling the transport. Check for
 * a path, credentials, query string or fragment in the configured origin.
 */
export class SessionOriginError extends Data.TaggedError(
  "XrpcSessionOriginError",
)<{
  readonly message: string;
}> {}

/**
 * Create a {@link SessionClient} for the verified PDS in a {@link Session}.
 * Supply an HTTPS origin or an HTTP loopback origin. Invalid origins
 * fail with {@link SessionOriginError} before the first request.
 *
 * **Details**
 *
 * The client checks the destination, sets `redirect` to `"error"` and
 * passes the abort signal to `send`. Each dispatched call invokes
 * `send` once. The session provides the transport, so constructing
 * the client needs no HTTP client layer.
 *
 * **Gotchas**
 *
 * The client checks the resource server's `DPoP-Nonce` header even on
 * error responses. A missing nonce leads to {@link SessionTransportError}
 * before the remote error body can be decoded.
 *
 * **Example** (Check a session adapter with a local response)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Xrpc, XrpcClient } from "effect-atproto";
 *
 * const status = Xrpc.query("com.example.account.status", {
 *   output: Xrpc.json(Schema.Struct({ ready: Schema.Boolean })),
 * });
 *
 * const ready = Effect.gen(function* () {
 *   const account = yield* XrpcClient.fromSession({
 *     origin: "https://pds.example.com",
 *     send: () => Effect.succeed(Response.json(
 *       { ready: true },
 *       { headers: { "DPoP-Nonce": "test-nonce" } },
 *     )),
 *   });
 *   return (yield* account.query(status, {})).ready;
 * });
 *
 * await Effect.runPromise(ready); // true
 * ```
 */
export const fromSession = <E>(
  session: Session<E>,
): Effect.Effect<SessionClient<E>, SessionOriginError> =>
  Effect.gen(function* () {
    const pds = URL.parse(session.origin);

    if (
      pds === null ||
      pds.href !== `${pds.origin}/` ||
      (pds.protocol !== "https:" &&
        !(pds.protocol === "http:" && isLoopback(pds.hostname)))
    )
      return yield* new SessionOriginError({
        message: "Expected an HTTPS PDS origin or an HTTP loopback origin.",
      });

    const { origin } = pds;

    // HttpClient wraps transport failures in an unknown cause. Only this
    // session can construct a failure carrying its particular adapter error.
    class Failure extends SessionTransportError<E> {}

    const isFailure = Schema.is(Schema.instanceOf(Failure));
    const direct = unaryOperations(sessionClient(session, origin, Failure));

    function operations(
      routing?: SessionRouting,
    ): Effect.Effect<typeof direct, Failure> {
      if (routing === undefined) return Effect.succeed(direct);

      if (!validRouting(routing))
        return Effect.fail(
          new Failure({ reason: sessionReasons.InvalidRouting() }),
        );

      return Effect.succeed(
        unaryOperations(sessionClient(session, origin, Failure, routing)),
      );
    }

    function sessionFailure<Code extends string>(
      error: UnaryError<Code> | Failure,
    ) {
      if (
        Predicate.isTagged(error, "XrpcTransportError") &&
        Predicate.isError(error.cause) &&
        isFailure(error.cause.cause)
      )
        return error.cause.cause;

      return error;
    }

    return {
      query: (endpoint, options) =>
        operations(options.routing).pipe(
          Effect.flatMap((xrpc) =>
            xrpc.query(endpoint, { ...options, origin }),
          ),
          Effect.mapError(sessionFailure),
        ),
      procedure: (endpoint, options) =>
        operations(options.routing).pipe(
          Effect.flatMap((xrpc) =>
            xrpc.procedure(endpoint, { ...options, origin }),
          ),
          Effect.mapError(sessionFailure),
        ),
    } satisfies SessionClient<E>;
  });

/**
 * The part of an established `@atproto/oauth-client` session used by
 * {@link fromOAuthSession}. The OAuth client owns discovery, storage,
 * refresh, DPoP proofs and sign-out.
 */
export interface OAuthSession {
  /** The account selected at login. */
  readonly did: string;
  /** Read the verified PDS audience, account DID and granted scopes. */
  getTokenInfo(): PromiseLike<{
    readonly aud: string;
    readonly sub: string;
    readonly scope: string;
  }>;
  /** Send the absolute PDS URL with the supplied signal and redirect policy. */
  fetchHandler(url: string, init: RequestInit): PromiseLike<Response>;
}

/**
 * The OAuth client could not supply token information, the account
 * changed, or the grant lacks the `atproto` scope. Restore the account
 * or sign in again. A later request can fail with
 * {@link OAuthSendError} in the session transport error.
 */
export class OAuthSessionError extends Data.TaggedError(
  "XrpcOAuthSessionError",
)<{
  readonly reason: "token-info" | "account" | "scope";
}> {}

/**
 * The OAuth adapter failed to send a request. The session reports this
 * as the cause of the `Send` reason without exposing the provider response.
 */
export class OAuthSendError extends Data.TaggedError("XrpcOAuthSendError") {}

/**
 * A bound account. The default send error comes from {@link fromOAuthSession}.
 * Managed sessions preserve the adapter failure in E. The DID and origin identify
 * the account and PDS. Check the granted scope string before offering writes.
 */
export interface OAuthAccount<E = OAuthSendError> {
  readonly client: SessionClient<E>;
  readonly did: Did;
  readonly origin: string;
  readonly scope: string;
}

const oauth = <A, E>(run: () => PromiseLike<A>, error: () => E) =>
  Effect.callback<A, E>((resume) => {
    void run().then(
      (value) => resume(Effect.succeed(value)),
      () => resume(Effect.fail(error())),
    );
  }).pipe(Effect.catchDefect(() => Effect.fail(error())));

/**
 * Bind an official OAuth session to its verified PDS. Returns the
 * {@link SessionClient}, account DID, PDS origin and granted scope string.
 * Check the grant before offering an operation that needs permission.
 *
 * **Details**
 *
 * Binding reads token metadata once and fails with {@link OAuthSessionError}
 * or {@link SessionOriginError}. The client passes absolute URLs to the
 * session so a refresh cannot retarget a write. Bind again after a new grant.
 * For a custom Effect transport, use {@link fromSession}.
 *
 * **Example** (Check the signed-in account at the PDS)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Syntax, Xrpc, XrpcClient } from "effect-atproto";
 *
 * const getSession = Xrpc.query("com.atproto.server.getSession", {
 *   output: Xrpc.json(Schema.Struct({ did: Syntax.Did })),
 * });
 *
 * const currentAccount = (session: XrpcClient.OAuthSession) =>
 *   Effect.gen(function* () {
 *     const { client } = yield* XrpcClient.fromOAuthSession(session);
 *     return yield* client.query(getSession, {});
 *   });
 * ```
 */
export const fromOAuthSession = Effect.fn("XrpcClient.fromOAuthSession")(
  function* (
    session: OAuthSession,
  ): Effect.fn.Return<OAuthAccount, OAuthSessionError | SessionOriginError> {
    const { aud, sub, scope } = yield* oauth(
      () => session.getTokenInfo(),
      () => new OAuthSessionError({ reason: "token-info" }),
    );

    if (sub !== session.did || !Schema.is(Did)(sub))
      return yield* new OAuthSessionError({ reason: "account" });

    if (!Arr.contains(Text.split(scope, " "), "atproto"))
      return yield* new OAuthSessionError({ reason: "scope" });

    const client = yield* fromSession({
      origin: aud,
      send: (url, init) =>
        oauth(
          () => session.fetchHandler(url, init),
          () => new OAuthSendError(),
        ),
    });

    return { client, did: sub, origin: aud, scope };
  },
);

const isLoopback = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "[::1]" ||
  /^127(?:\.[0-9]{1,3}){3}$/u.test(hostname);

type RequestOptions<P extends Schema.Top> = {
  readonly origin: string;
  readonly params?: P["~type.make.in"];
};

type Upload<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
> = [
  endpoint: UnaryEndpoint<P, I, O> & { readonly input: Xrpc.Bytes<string> },
  options: RequestOptions<P> & { readonly input: Call.UploadBytes<R> },
];

type UnaryCall<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
> =
  | Upload<P, I, O, R>
  | [
      endpoint: UnaryEndpoint<P, I, O> & { readonly input?: Xrpc.Json<I> },
      options: RequestOptions<P> & { readonly input?: I["Type"] },
    ];

function isUpload<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
>(call: UnaryCall<P, I, O, R>): call is Upload<P, I, O, R> {
  return Predicate.isTagged(call[0].input, "Bytes");
}

function unaryOperations(transport: HttpClient.HttpClient) {
  const http = transport.pipe(HttpClient.withScope);

  const send = Effect.fnUntraced(function* (
    endpoint: Call.Endpoint,
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const { nsid, errors } = endpoint;

    const response = yield* http
      .execute(request)
      .pipe(Effect.mapError((cause) => new TransportError({ nsid, cause })));

    const { status, headers } = response;

    const details = {
      nsid,
      status,
      retryAfter: Option.fromNullishOr(headers["retry-after"]),
    };

    const mediaType = Option.fromNullishOr(
      responseMediaType(headers["content-type"]),
    );

    if (status < 200 || status >= 300) {
      return yield* remoteFailure(response.json, details, mediaType, errors);
    }

    return { response, details, mediaType };
  });

  const read = Effect.fnUntraced(function* (
    endpoint: Call.Endpoint,
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const { response, details, mediaType } = yield* send(endpoint, request);

    if (!endpoint.output) {
      const body = yield* response.text.pipe(
        Effect.mapError(
          (cause) =>
            new ResponseError({
              ...details,
              reason: "body",
              mediaType,
              cause,
            }),
        ),
      );

      if (body !== "")
        return yield* new ResponseError({
          ...details,
          reason: "body",
          mediaType,
        });

      return undefined;
    }

    if (!Option.contains(mediaType, jsonMediaType)) {
      return yield* new ResponseError({
        ...details,
        reason: "media-type",
        mediaType,
      });
    }

    const body = yield* response.json.pipe(
      Effect.mapError(
        (cause) =>
          new ResponseError({
            ...details,
            reason: "body",
            mediaType,
            cause,
          }),
      ),
    );

    return { body, details, mediaType };
  }, Effect.scoped);

  const openDownload = (
    endpoint: Call.Endpoint,
    request: HttpClientRequest.HttpClientRequest,
    output: Xrpc.Bytes<string>,
  ) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const attempt = yield* Scope.fork(yield* Effect.scope);

        return yield* restore(
          Effect.gen(function* () {
            const { response, details, mediaType } = yield* send(
              endpoint,
              request,
            );

            const contentType = response.headers["content-type"];

            if (
              contentType === undefined ||
              !matchContentType(output.mediaType, contentType)
            ) {
              return yield* new ResponseError({
                ...details,
                reason: "media-type",
                mediaType,
              });
            }

            const contentLength = reportedContentLength(
              response.headers["content-length"],
            );

            const download = {
              body: downloadBody(
                response,
                attempt,
                { ...details, mediaType },
                contentLength,
              ),
              contentType,
            };

            return contentLength === undefined
              ? download
              : { ...download, contentLength };
          }),
        ).pipe(
          Scope.provide(attempt),
          Effect.onError((cause) =>
            Scope.close(attempt, Exit.failCause(cause)),
          ),
        );
      }),
    );

  // Each overload keeps the services its descriptor requires. Only a procedure can upload a stream.
  function call<D extends Xrpc.Query>(
    endpoint: D,
    options: Call.Query<D>["options"],
  ): Call.Query<D>["result"];
  function call<D extends Xrpc.Procedure, R>(
    endpoint: D,
    options: Call.Procedure<D, R>["options"],
  ): Call.Procedure<D, R>["result"];
  function call<
    P extends Schema.Top,
    I extends Schema.Top,
    O extends Schema.Top,
    R,
  >(...args: UnaryCall<P, I, O, R>) {
    const [endpoint, options] = args;

    return Effect.gen(function* () {
      const { nsid, output } = endpoint;
      const url = yield* endpointUrl(nsid, options.origin);
      const urlParams = yield* endpointParams(endpoint, options.params);

      const request = (
        Predicate.isTagged(endpoint, "Query")
          ? HttpClientRequest.get
          : HttpClientRequest.post
      )(url, {
        headers: {
          accept: Predicate.isTagged(output, "Bytes")
            ? output.mediaType
            : jsonMediaType,
        },
        urlParams,
      });

      const outgoing = yield* withInput(request, args);

      if (Predicate.isTagged(output, "Bytes"))
        return yield* openDownload(endpoint, outgoing, output);
      const result = yield* read(endpoint, outgoing);

      if (!output || !result) return undefined;

      return yield* Schema.decodeEffect(Schema.toCodecJson(output.schema))(
        result.body,
      ).pipe(
        Effect.mapError(
          (cause) =>
            new ResponseError({
              ...result.details,
              reason: "schema",
              mediaType: result.mediaType,
              cause,
            }),
        ),
      );
    }).pipe(
      Effect.withSpan("XrpcClient.call", {
        attributes: { "xrpc.nsid": endpoint.nsid },
      }),
    );
  }

  const sendQuery: Query = call;
  const sendProcedure: Procedure = call;

  return { query: sendQuery, procedure: sendProcedure };
}

function openSubscription<D extends Xrpc.Subscription>(
  endpoint: D,
  options: Call.Subscription<D>["options"],
): Call.Subscription<D>["result"];
function openSubscription<P extends Schema.Top, M extends Schema.Top>(
  endpoint: SubscriptionEndpoint<P, M>,
  options: {
    readonly origin: string;
    readonly params?: P["~type.make.in"];
    readonly traceFrame?: Call.SubscriptionFrameTrace<Xrpc.Subscription>;
  },
) {
  const { nsid } = endpoint;

  return Stream.unwrap(
    Effect.gen(function* () {
      const url = yield* endpointUrl(nsid, options.origin);
      const urlParams = yield* endpointParams(endpoint, options.params);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

      if (urlParams) url.search = UrlParams.toString(urlParams);

      const socket = yield* Socket.makeWebSocket(url.href, {
        highWaterMark: maxFrameBytes * 2,
      });

      const openError = (cause: unknown) =>
        new SubscriptionError({
          nsid,
          reason: subscriptionReasons.Open({ cause }),
        });

      const reader = yield* socket.reader.pipe(
        Effect.mapError(openError),
        Effect.catchDefect((cause) => Effect.fail(openError(cause))),
      );

      return Stream.fromEffectRepeat(reader.pull).pipe(
        Stream.mapError(
          (cause) =>
            new SubscriptionError({
              nsid,
              reason: Predicate.isTagged(cause.reason, "SocketCloseError")
                ? subscriptionReasons.Closed({
                    code: cause.reason.code,
                    closeReason: Option.fromNullishOr(
                      cause.reason.closeReason,
                    ).pipe(Option.filter((reason) => reason.length > 0)),
                  })
                : subscriptionReasons.Read({ cause }),
            }),
        ),
        Stream.flattenIterable,
        Stream.flatMap((bytes) =>
          Stream.unwrap(decodeMessage(endpoint, bytes, options.traceFrame)),
        ),
      );
    }),
  );
}

const recordFrameSpan = Effect.fnUntraced(function* (
  trace: Call.SubscriptionFrameSpan,
  startTime: bigint,
  endTime: bigint,
) {
  // The parent is known only after decoding yields the message.
  const tracer = yield* Effect.tracer;

  const span = tracer.span({
    name: trace.name,
    parent: Option.some(trace.parent),
    annotations: Context.empty(),
    links: [],
    startTime,
    kind: "consumer",
    root: false,
    sampled: true,
  });

  for (const [key, attribute] of Rec.toEntries(trace.attributes ?? {}))
    span.attribute(key, attribute);

  span.end(endTime, Exit.void);
});

const decodeMessage = Effect.fnUntraced(function* <M extends Schema.Top>(
  endpoint: SubscriptionEndpoint<Schema.Top, M>,
  bytes: Uint8Array | string,
  traceFrame?: Call.SubscriptionFrameTrace<Xrpc.Subscription>,
) {
  const { nsid } = endpoint;

  const tracing = traceFrame !== undefined && (yield* References.TracerEnabled);

  const clock =
    tracing && (yield* References.TracerTimingEnabled)
      ? yield* Clock.Clock
      : undefined;

  const startTime = clock?.currentTimeNanosUnsafe() ?? 0n;

  const frame = yield* readFrame(bytes).pipe(
    Effect.mapError(
      (cause) =>
        new SubscriptionError({
          nsid,
          reason: subscriptionReasons.Frame({ cause }),
        }),
    ),
  );

  if (Predicate.isTagged(frame, "None")) return Stream.empty;

  if (Predicate.isTagged(frame.value, "Error")) {
    const { error, message } = frame.value;

    return yield* new SubscriptionError({
      nsid,
      reason: subscriptionReasons.Remote({
        error: remoteReason(error, message, endpoint.errors),
      }),
    });
  }

  const { type, payload } = frame.value;

  if (!isMessageTag(type)) return Stream.empty;

  const schema = Rec.get(endpoint.message, type);

  if (Option.isNone(schema)) return Stream.empty;

  const value = yield* Schema.decodeEffect(schema.value)(payload).pipe(
    Effect.mapError(
      (cause) =>
        new SubscriptionError({
          nsid,
          reason: subscriptionReasons.Message({ type, cause }),
        }),
    ),
  );

  const message = { _tag: type, payload: value };

  if (tracing) {
    const endTime = clock?.currentTimeNanosUnsafe() ?? 0n;
    const selected = yield* traceFrame(message);

    if (Option.isSome(selected) && selected.value.parent.sampled)
      yield* recordFrameSpan(selected.value, startTime, endTime);
  }

  return Stream.make(message);
});

function withInput<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
>(request: HttpClientRequest.HttpClientRequest, call: UnaryCall<P, I, O, R>) {
  const { nsid } = call[0];

  if (isUpload(call)) {
    const [endpoint, options] = call;

    return Effect.gen(function* () {
      const context = yield* Effect.context<Exclude<R, Scope.Scope>>();

      const { body, ...metadata } = yield* uploadBytes(
        endpoint.input.mediaType,
        options.input,
      ).pipe(
        Effect.mapError(
          (cause) =>
            new RequestError({
              nsid,
              reason: "input",
              message:
                "Expected bytes with a matching concrete media type and valid length.",
              cause,
            }),
        ),
      );

      if (Predicate.isUint8Array(body))
        return HttpClientRequest.bodyUint8Array(
          request,
          body,
          metadata.contentType,
        );

      return HttpClientRequest.bodyStream(
        request,
        Stream.provideContext(Stream.scoped(body), context),
        metadata,
      );
    });
  }

  const [{ input: descriptor }, options] = call;

  if (!descriptor) return Effect.succeed(request);

  return Schema.encodeUnknownEffect(Schema.toCodecJson(descriptor.schema))(
    options.input,
  ).pipe(
    Effect.flatMap((body) => HttpClientRequest.bodyJson(request, body)),
    Effect.mapError(
      (cause) =>
        new RequestError({
          nsid,
          reason: "input",
          message: "Invalid XRPC JSON input.",
          cause,
        }),
    ),
  );
}

function downloadBody(
  response: HttpClientResponse.HttpClientResponse,
  attempt: Scope.Closeable,
  details: ResponseDetails & Pick<ResponseError, "mediaType">,
  contentLength?: number,
) {
  let opened = false;

  return Stream.suspend(() => {
    if (opened || Predicate.isTagged(attempt.state, "Closed")) {
      return Stream.fail(new ResponseError({ ...details, reason: "body" }));
    }

    opened = true;

    return response.stream.pipe(
      Stream.catchIf(
        (error) =>
          Predicate.isTagged(error.reason, "EmptyBodyError") &&
          (contentLength === undefined || contentLength === 0),
        () => Stream.empty,
      ),
      Stream.mapError(
        (cause) =>
          new ResponseError({
            ...details,
            reason: "body",
            cause,
          }),
      ),
      Stream.onExit((exit) => Scope.close(attempt, exit)),
    );
  });
}

const remoteFailure = Effect.fnUntraced(function* (
  body: HttpClientResponse.HttpClientResponse["json"],
  details: ResponseDetails,
  mediaType: ResponseError["mediaType"],
  errors?: ReadonlyArray<string>,
) {
  if (!Option.contains(mediaType, jsonMediaType))
    return yield* new ResponseError({
      ...details,
      reason: "error-envelope",
      mediaType,
    });

  const remote = yield* Effect.result(
    body.pipe(Effect.flatMap(decodeErrorEnvelope)),
  );

  if (Result.isFailure(remote))
    return yield* new ResponseError({
      ...details,
      reason: "error-envelope",
      mediaType,
      cause: remote.failure,
    });
  const { error: code, message } = remote.success;

  return yield* new RemoteError({
    ...details,
    reason: remoteReason(code, message, errors),
  });
});

function remoteReason(
  code: string,
  message?: string,
  errors?: ReadonlyArray<string>,
): RemoteReason<string> {
  const fields = { code, message: Option.fromNullishOr(message) };

  return errors?.includes(code)
    ? remoteReasons.Declared(fields)
    : remoteReasons.Undeclared(fields);
}
