/**
 * Call XRPC endpoints with {@link XrpcClient}. A descriptor defines the
 * request and response schemas. Each call selects the server by origin.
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
 * const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));
 *
 * const lookup = Effect.gen(function* () {
 *   const client = yield* XrpcClient;
 *   const { did } = yield* client.query(Identity.resolveHandle, {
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
} from "effect";
import {
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
  UrlParams,
} from "effect/http";
import { Socket } from "effect/socket";
import type * as Xrpc from "./Xrpc.js";
import type * as XrpcBody from "./XrpcBody.js";
import type {
  CallOptions,
  ClientOutput,
  ClientServices,
  Endpoint,
  ErrorCode,
  OutgoingBytes,
  SubscriptionClientServices,
  SubscriptionFrameSpan,
  SubscriptionFrameTrace,
  SubscriptionOptions,
} from "./XrpcTypes.js";
import {
  matchContentType,
  outgoingBytes,
  reportedContentLength,
} from "./internal/bytes.js";
import {
  decodeErrorEnvelope,
  isMessageTag,
  maxFrameBytes,
  messageSchema,
  readFrame,
} from "./internal/eventStream.js";
import { encodeParams } from "./internal/queryParams.js";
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
export class XrpcRequestError extends Data.TaggedError("XrpcRequestError")<{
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
export class XrpcTransportError extends Data.TaggedError("XrpcTransportError")<{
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
 * malformed error response produces an {@link XrpcResponseError}.
 *
 * **Example** (Treat only a missing handle as an empty result)
 *
 * ```ts
 * import { Effect, Option } from "effect";
 * import { Identity, type Syntax, XrpcClient } from "effect-atproto";
 *
 * const findDid = (handle: Syntax.Handle) =>
 *   XrpcClient.use((client) =>
 *     client.query(Identity.resolveHandle, {
 *       origin: "https://public.api.bsky.app",
 *       params: { handle },
 *     }),
 *   ).pipe(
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
export class XrpcRemoteError<
  Code extends string = string,
> extends Data.TaggedError("XrpcRemoteError")<
  ResponseDetails & { readonly reason: RemoteReason<Code> }
> {}

/**
 * The client received a response it could not decode. Inspect `status`,
 * `mediaType`, and `reason` to identify the failure.
 *
 * - `error-envelope` means a non-2xx response lacked a valid XRPC error.
 * - `media-type` means the success response had a missing or unexpected content type.
 * - `body` covers read failures, invalid JSON, and unexpected or reused bodies.
 * - `schema` means the decoded JSON failed the endpoint's output schema.
 */
export class XrpcResponseError extends Data.TaggedError("XrpcResponseError")<
  ResponseDetails & {
    readonly reason: "error-envelope" | "media-type" | "body" | "schema";
    readonly mediaType: Option.Option<string>;
    readonly cause?: unknown;
  }
> {}

/**
 * Failures from an XRPC query or procedure. Match the error's `_tag` to
 * distinguish request validation, transport failure, a server error, and
 * response decoding. `Code` narrows the declared codes in {@link XrpcRemoteError}.
 */
export type XrpcError<Code extends string = string> =
  | XrpcRequestError
  | XrpcTransportError
  | XrpcRemoteError<Code>
  | XrpcResponseError;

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
 * optional message, with the same tags as {@link XrpcRemoteError}.
 */
export class XrpcSubscriptionError<
  Code extends string = string,
> extends Data.TaggedError("XrpcSubscriptionError")<{
  readonly nsid: string;
  readonly reason: SubscriptionReason<Code>;
}> {}

function endpointUrl(nsid: string, origin: string) {
  return Schema.decodeEffect(Schema.URLFromString)(origin).pipe(
    Effect.mapError(
      (cause) =>
        new XrpcRequestError({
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
          new XrpcRequestError({
            nsid,
            reason: "origin",
            message:
              "Expected an HTTP(S) origin with no credentials, path, query, or fragment.",
          }),
        );
      }

      if (!isNsid(nsid)) {
        return Effect.fail(
          new XrpcRequestError({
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
            new XrpcRequestError({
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
 * Effect service for XRPC queries, procedures, and subscriptions.
 * Use {@link XrpcClient.query} to read data, {@link XrpcClient.procedure}
 * to submit a request body, or {@link XrpcClient.subscribe} to receive events.
 *
 * One client can call several servers. Pass an HTTP or HTTPS origin
 * without credentials, a path, a query, or a fragment. The client builds
 * the endpoint URL from the descriptor's NSID.
 *
 * **Details**
 *
 * {@link XrpcClient.layer} requires an Effect HTTP client. Each call also requires
 * any services its schemas use. Subscriptions require a WebSocket constructor.
 */
// oxlint-disable-next-line effecttsgo/leaking-requirements -- Callers supply the requirements of their endpoint schemas. The layer supplies only the HTTP transport.
export class XrpcClient extends Context.Service<
  XrpcClient,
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
     * {@link XrpcResponseError}.
     *
     * **Example** (Count downloaded bytes without buffering the blob)
     *
     * ```ts
     * import { Effect, Stream } from "effect";
     * import { Sync, type Syntax, XrpcClient } from "effect-atproto";
     *
     * const blobSize = (origin: string, did: Syntax.Did, cid: string) =>
     *   Effect.gen(function* () {
     *     const client = yield* XrpcClient;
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
    readonly query: <D extends Xrpc.Query>(
      endpoint: D,
      options: CallOptions<D, never>,
    ) => Effect.Effect<
      ClientOutput<D, XrpcResponseError>,
      XrpcError<ErrorCode<D>>,
      ClientServices<D, never>
    >;

    /**
     * Send a POST request. Pass the request body as `input` and any URL
     * parameters as `params`. Omit each field if the descriptor omits its schema.
     *
     * **Details**
     *
     * For {@link XrpcBody.json}, the client encodes the value with the input
     * schema. For {@link XrpcBody.bytes}, pass a stream of byte chunks in
     * `input.body`. A wildcard media type requires a concrete `input.contentType`.
     * The optional `input.contentLength` gives the byte count.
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
     * import { Xrpc, XrpcBody, XrpcClient } from "effect-atproto";
     *
     * const countWords = Xrpc.procedure("com.example.text.countWords", {
     *   input: XrpcBody.json(Schema.Struct({ text: Schema.String })),
     *   output: XrpcBody.json(Schema.Struct({ count: Schema.Int })),
     * });
     *
     * const count = (origin: string, text: string) =>
     *   XrpcClient.use((client) =>
     *     client.procedure(countWords, { origin, input: { text } }),
     *   );
     * ```
     */
    readonly procedure: <D extends Xrpc.Procedure, R>(
      endpoint: D,
      options: CallOptions<D, R>,
    ) => Effect.Effect<
      ClientOutput<D, XrpcResponseError>,
      XrpcError<ErrorCode<D>>,
      ClientServices<D, R>
    >;

    /**
     * Stream decoded events from a WebSocket endpoint. The client converts
     * an HTTP origin to `ws:` and an HTTPS origin to `wss:`.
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
     *   const client = yield* XrpcClient;
     *   const events = client.subscribe(Sync.subscribeRepos, {
     *     origin: "https://bsky.network",
     *     params: {},
     *   });
     *   return yield* Stream.runHead(events);
     * }).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));
     * ```
     */
    readonly subscribe: <D extends Xrpc.Subscription>(
      endpoint: D,
      options: SubscriptionOptions<D>,
    ) => Stream.Stream<
      Xrpc.SubscriptionMessage<D>,
      XrpcRequestError | XrpcSubscriptionError<ErrorCode<D>>,
      Socket.WebSocketConstructor | SubscriptionClientServices<D>
    >;
  }
>()("effect-atproto/XrpcClient") {
  private static readonly make = Effect.map(HttpClient.HttpClient, (http) =>
    XrpcClient.of({ ...xrpcUnaryOperations(http), subscribe }),
  );

  /**
   * Build the client with an Effect HTTP transport. The transport must return
   * non-2xx responses so the client can decode {@link XrpcRemoteError}.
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
   *   XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
   *   Socket.layerWebSocketConstructorGlobal,
   * );
   * ```
   */
  static readonly layer = Layer.effect(this, this.make);
}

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
  endpoint: UnaryEndpoint<P, I, O> & { readonly input: XrpcBody.Bytes<string> },
  options: RequestOptions<P> & { readonly input: OutgoingBytes<string, R> },
];

type UnaryCall<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
> =
  | Upload<P, I, O, R>
  | [
      endpoint: UnaryEndpoint<P, I, O> & { readonly input?: XrpcBody.Json<I> },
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

/** @internal */
export function xrpcUnaryOperations(
  transport: HttpClient.HttpClient,
): Pick<ReturnType<typeof XrpcClient.of>, "query" | "procedure"> {
  const http = transport.pipe(HttpClient.withScope);

  const send = Effect.fnUntraced(function* (
    endpoint: Endpoint,
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const { nsid, errors } = endpoint;

    const response = yield* http
      .execute(request)
      .pipe(
        Effect.mapError((cause) => new XrpcTransportError({ nsid, cause })),
      );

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
    endpoint: Endpoint,
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const { response, details, mediaType } = yield* send(endpoint, request);

    if (!endpoint.output) {
      const body = yield* response.text.pipe(
        Effect.mapError(
          (cause) =>
            new XrpcResponseError({
              ...details,
              reason: "body",
              mediaType,
              cause,
            }),
        ),
      );

      if (body !== "")
        return yield* new XrpcResponseError({
          ...details,
          reason: "body",
          mediaType,
        });

      return undefined;
    }

    if (!Option.contains(mediaType, jsonMediaType)) {
      return yield* new XrpcResponseError({
        ...details,
        reason: "media-type",
        mediaType,
      });
    }

    const body = yield* response.json.pipe(
      Effect.mapError(
        (cause) =>
          new XrpcResponseError({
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
    endpoint: Endpoint,
    request: HttpClientRequest.HttpClientRequest,
    output: XrpcBody.Bytes<string>,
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
              return yield* new XrpcResponseError({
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

  // The overload carries the descriptor's concrete output and service requirements.
  function call<D extends Endpoint, R>(
    endpoint: D,
    options: CallOptions<D, R>,
  ): Effect.Effect<
    ClientOutput<D, XrpcResponseError>,
    XrpcError<ErrorCode<D>>,
    ClientServices<D, R>
  >;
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
      const query = yield* endpointParams(endpoint, options.params);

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
        urlParams: query,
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
            new XrpcResponseError({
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

  return { query: call, procedure: call };
}

function subscribe<D extends Xrpc.Subscription>(
  endpoint: D,
  options: SubscriptionOptions<D>,
): Stream.Stream<
  Xrpc.SubscriptionMessage<D>,
  XrpcRequestError | XrpcSubscriptionError<ErrorCode<D>>,
  Socket.WebSocketConstructor | SubscriptionClientServices<D>
>;
function subscribe<P extends Schema.Top, M extends Schema.Top>(
  endpoint: SubscriptionEndpoint<P, M>,
  options: {
    readonly origin: string;
    readonly params?: P["~type.make.in"];
    readonly traceFrame?: SubscriptionFrameTrace<Xrpc.Subscription>;
  },
) {
  const { nsid } = endpoint;

  return Stream.unwrap(
    Effect.gen(function* () {
      const url = yield* endpointUrl(nsid, options.origin);
      const query = yield* endpointParams(endpoint, options.params);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

      if (query) url.search = UrlParams.toString(query);

      const socket = yield* Socket.makeWebSocket(url.href, {
        highWaterMark: maxFrameBytes * 2,
      });

      const openError = (cause: unknown) =>
        new XrpcSubscriptionError({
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
            new XrpcSubscriptionError({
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
  trace: SubscriptionFrameSpan,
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
  traceFrame?: SubscriptionFrameTrace<Xrpc.Subscription>,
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
        new XrpcSubscriptionError({
          nsid,
          reason: subscriptionReasons.Frame({ cause }),
        }),
    ),
  );

  if (Predicate.isTagged(frame, "None")) return Stream.empty;

  if (Predicate.isTagged(frame.value, "Error")) {
    const { error, message } = frame.value;

    return yield* new XrpcSubscriptionError({
      nsid,
      reason: subscriptionReasons.Remote({
        error: remoteReason(error, message, endpoint.errors),
      }),
    });
  }

  const { type, payload } = frame.value;

  if (!isMessageTag(type)) return Stream.empty;

  const schema = messageSchema(endpoint.message, type);

  if (Option.isNone(schema)) return Stream.empty;

  const value = yield* Schema.decodeEffect(schema.value)(payload).pipe(
    Effect.mapError(
      (cause) =>
        new XrpcSubscriptionError({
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

      const { body, ...metadata } = yield* outgoingBytes(
        endpoint.input.mediaType,
        options.input,
      ).pipe(
        Effect.mapError(
          (cause) =>
            new XrpcRequestError({
              nsid,
              reason: "input",
              message:
                "Expected a byte stream with a matching concrete media type and valid length.",
              cause,
            }),
        ),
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
        new XrpcRequestError({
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
  details: ResponseDetails & Pick<XrpcResponseError, "mediaType">,
  contentLength?: number,
) {
  let opened = false;

  return Stream.suspend(() => {
    if (opened || Predicate.isTagged(attempt.state, "Closed")) {
      return Stream.fail(new XrpcResponseError({ ...details, reason: "body" }));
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
          new XrpcResponseError({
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
  mediaType: XrpcResponseError["mediaType"],
  errors?: ReadonlyArray<string>,
) {
  if (!Option.contains(mediaType, jsonMediaType))
    return yield* new XrpcResponseError({
      ...details,
      reason: "error-envelope",
      mediaType,
    });

  const remote = yield* Effect.result(
    body.pipe(Effect.flatMap(decodeErrorEnvelope)),
  );

  if (Result.isFailure(remote))
    return yield* new XrpcResponseError({
      ...details,
      reason: "error-envelope",
      mediaType,
      cause: remote.failure,
    });
  const { error: code, message } = remote.success;

  return yield* new XrpcRemoteError({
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
