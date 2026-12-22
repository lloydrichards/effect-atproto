/**
 * Calls unary XRPC endpoints over Effect HTTP and opens XRPC event streams
 * over WebSocket. Pass an explicit origin on each call.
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
 * The call failed to construct a request. Inspect `reason` for the
 * invalid origin, NSID, parameters, or input.
 */
export class XrpcRequestError extends Data.TaggedError("XrpcRequestError")<{
  readonly nsid: string;
  readonly reason: "origin" | "nsid" | "params" | "input";
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * The HTTP client failed while obtaining a response. The `cause` contains
 * the underlying transport failure.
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
 * A non-success HTTP response with an XRPC JSON error envelope. A `Declared`
 * reason carries a code from the endpoint descriptor, while `Undeclared`
 * preserves any other server code. HTTP status and raw `Retry-After` are
 * available independently of the reason. Missing error messages and
 * `Retry-After` headers are None.
 */
export class XrpcRemoteError<
  Code extends string = string,
> extends Data.TaggedError("XrpcRemoteError")<
  ResponseDetails & { readonly reason: RemoteReason<Code> }
> {}

/**
 * The HTTP response could not be used as an XRPC result. Inspect `reason`
 * for envelope, media type, body, or schema failures and `status` for the
 * observed HTTP status. The media type is None if unavailable.
 */
export class XrpcResponseError extends Data.TaggedError("XrpcResponseError")<
  ResponseDetails & {
    readonly reason: "error-envelope" | "media-type" | "body" | "schema";
    readonly mediaType: Option.Option<string>;
    readonly cause?: unknown;
  }
> {}

/**
 * Failures exposed by a unary client call. The type parameter narrows the codes
 * in the declared branch of {@link XrpcRemoteError}.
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
 * A subscription attempt failed. `reason` distinguishes an opening failure,
 * socket read, peer close, wire framing, payload validation, and remote error.
 * A peer close always preserves the WebSocket close code. A remote error frame
 * preserves the XRPC code and optional message. Missing close reasons and
 * remote messages are None.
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
 * Effect service for typed XRPC queries, procedures, and subscriptions. The
 * destination is an explicit HTTP(S) origin. Provide schema services and the
 * subscription WebSocket constructor at the call site.
 */
// oxlint-disable-next-line effecttsgo/leaking-requirements -- Callers supply the requirements of their endpoint schemas. The layer supplies only the HTTP transport.
export class XrpcClient extends Context.Service<
  XrpcClient,
  {
    /**
     * Send a GET. Byte results open inside the caller's Scope and expose headers
     * before the one-shot body is read.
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
     * Send a POST using the descriptor's request body. A byte input is sent
     * as one attempt. The transport scopes the upload stream. The caller
     * supplies its other services and scopes any byte response.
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
     * Open one WebSocket each time the returned stream runs. Stopping the
     * stream closes its connection. The stream scopes parameter encoding
     * and message decoding. Pass the cursor in the endpoint's `params`
     * on each attempt and reuse a saved cursor when reconnecting.
     * Supply `traceFrame` to correlate decoded frames with their causal spans.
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
   * Provide the XRPC client with an Effect HTTP client for unary calls. The
   * HTTP transport exposes non-success responses for XRPC envelope decoding.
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
