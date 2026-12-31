/**
 * Derive the client and handler contracts from XRPC endpoint descriptors.
 */
import type {
  Effect,
  Option,
  Schema,
  Scope,
  Stream,
  Tracer,
  Types,
} from "effect";
import type { HttpServerRequest } from "effect/http";
import type { Socket } from "effect/socket";
import type * as Xrpc from "./Xrpc.js";
import type {
  RequestError,
  ResponseError,
  SessionRouting,
  SubscriptionError,
  UnaryError,
} from "./XrpcClient.js";

type RequestReadError = Stream.Error<
  HttpServerRequest.HttpServerRequest["stream"]
>;

/**
 * An XRPC query or procedure served over HTTP.
 */
export type Endpoint = Xrpc.Query | Xrpc.Procedure;

/**
 * A descriptor for any supported XRPC operation.
 */
export type Operation = Endpoint | Xrpc.Subscription;

/**
 * Registration binds one descriptor identity at a time.
 */
export type SingleOperation<D extends Operation> = string extends D["nsid"]
  ? never
  : true extends Types.IsUnion<D> | Types.IsUnion<D["nsid"]>
    ? never
    : D;

type Field<D, K extends PropertyKey> = D extends unknown
  ? D[K & keyof D]
  : never;

// A missing output contributes void to the result of a union of endpoints.
type Output<D> = D extends unknown
  ? "output" extends keyof D
    ? D["output"]
    : undefined
  : never;

type JsonBody<D, K extends "input" | "output"> = Extract<
  Field<D, K>,
  Xrpc.Json<Schema.Top>
>["schema"];

type ByteDescriptor<D, K extends "input" | "output"> = Extract<
  Field<D, K>,
  Xrpc.Bytes<string>
>;

type Params<D> = Extract<Field<D, "params">, Schema.Top>;

type WhenDefined<S, K extends string, A> = [S] extends [never]
  ? { readonly [P in K]?: never }
  : { readonly [P in K]: A };

/**
 * A wildcard descriptor requires a concrete content type. A fixed
 * descriptor supplies its own.
 */
type ContentType<MediaType extends string> = string extends MediaType
  ? { readonly contentType?: string }
  : MediaType extends `${string}/*`
    ? { readonly contentType: string }
    : { readonly contentType?: never };

type ByteStream<MediaType extends string, R> = StreamBody<R> &
  ContentType<MediaType>;

type StreamBody<R> = {
  readonly body: Stream.Stream<Uint8Array, unknown, R>;
  readonly contentLength?: number;
};

type BufferedBody = {
  readonly body: Uint8Array;
  readonly contentLength?: never;
};

// Intersect the argument objects so each endpoint accepts the same call.
// This preserves unions inside the individual parameter schemas.
type ParamsFor<P extends Schema.Top> = WhenDefined<
  P,
  "params",
  P["~type.make.in"]
>;

type CallParams<D extends Operation> = Types.UnionToIntersection<
  D extends unknown ? ParamsFor<Extract<D["params"], Schema.Top>> : never
>;

type ReadOptions<D extends Operation> = CallParams<D> & {
  readonly input?: never;
};

type InputFor<B> = [Extract<B, Xrpc.Bytes<string>>] extends [never]
  ? WhenDefined<
      Extract<B, Xrpc.Json<Schema.Top>>,
      "input",
      Extract<B, Xrpc.Json<Schema.Top>>["schema"]["Type"]
    >
  : {
      readonly input: ContentType<Extract<B, Xrpc.Bytes<string>>["mediaType"]>;
    };

// Keep the stream outside the intersection so TypeScript can infer the
// services needed by the upload directly from its body.
type ProcedureArguments<D extends Xrpc.Procedure, Body> = CallParams<D> &
  Types.UnionToIntersection<D extends unknown ? InputFor<D["input"]> : never> &
  ([ByteDescriptor<D, "input">] extends [never]
    ? object
    : { readonly input: Body });

/**
 * A frame span's name, causal parent, and tracing attributes. The transport
 * records the appropriate span kind and timing at the frame boundary.
 */
type FrameSpan = {
  readonly name: string;
  readonly parent: Tracer.AnySpan;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
};

/**
 * Select tracing metadata for a decoded subscription message. Return
 * None to skip tracing this frame.
 */
type FrameTrace<D extends Xrpc.Subscription> = (
  message: Xrpc.SubscriptionMessage<D>,
) => Effect.Effect<Option.Option<FrameSpan>>;

type SocketOptions<D extends Xrpc.Subscription> = {
  readonly origin: string;
  /** Correlate the decoding of each valid frame using its decoded message. */
  readonly traceFrame?: FrameTrace<D>;
} & NoInfer<ReadOptions<D>>;

type MessageSchema<D extends Xrpc.Subscription> = D extends unknown
  ? D["message"][keyof D["message"] & `#${string}`]
  : never;

/**
 * Services needed to encode parameters and decode incoming messages.
 * The subscription owns the scopes used by both codecs.
 */
type SubscriptionClientServices<D extends Xrpc.Subscription> = Exclude<
  Params<D>["EncodingServices"] | MessageSchema<D>["DecodingServices"],
  Scope.Scope
>;

/**
 * Services needed to encode outgoing subscription messages.
 */
export type SubscriptionServerServices<D> = D extends Xrpc.Subscription
  ? MessageSchema<D>["EncodingServices"]
  : never;

/**
 * The decoded parameters and body passed to the handler.
 */
export type HandlerRequest<D> = WhenDefined<
  Params<D>,
  "params",
  Params<D>["Type"]
> &
  ([ByteDescriptor<D, "input">] extends [never]
    ? WhenDefined<JsonBody<D, "input">, "input", JsonBody<D, "input">["Type"]>
    : { readonly input: Xrpc.ByteBody<RequestReadError> });

type BodyValue<Body, Bytes, Empty = void> =
  Body extends Xrpc.Json<infer S>
    ? S["Type"]
    : Body extends Xrpc.Bytes<string>
      ? Bytes
      : Empty;

/**
 * The result a unary client call returns, including any streaming body.
 */
type ClientOutput<D extends Endpoint> = D extends unknown
  ? BodyValue<D["output"], Xrpc.ByteBody<ResponseError>>
  : never;

/**
 * The value a unary handler returns for the declared response body.
 */
export type HandlerOutput<D, BodyR> = BodyValue<
  Output<D>,
  ByteStream<ByteDescriptor<D, "output">["mediaType"], BodyR>
>;

/**
 * The endpoint error codes declared in the descriptor.
 */
export type ErrorCode<D> = DeclaredCode<D>;

type DeclaredCode<D> = Extract<
  Field<D, "errors">,
  ReadonlyArray<string>
>[number];

/**
 * The request stream failure a handler can encounter while reading a byte upload.
 */
export type UploadReadError<D> = [ByteDescriptor<D, "input">] extends [never]
  ? never
  : RequestReadError;

/**
 * Services and scope needed to encode a unary request and consume its response.
 * The transport scopes uploads. The caller scopes downloads and unary codecs.
 */
type ReadServices<D extends Endpoint> =
  | Params<D>["EncodingServices"]
  | JsonBody<D, "output">["DecodingServices"]
  | ([ByteDescriptor<D, "output">] extends [never] ? never : Scope.Scope);

type ProcedureServices<D extends Xrpc.Procedure, R> =
  | ReadServices<D>
  | JsonBody<D, "input">["EncodingServices"]
  | ([ByteDescriptor<D, "input">] extends [never]
      ? never
      : Exclude<R, Scope.Scope>);

/**
 * Services needed to decode a unary request and encode its response.
 */
export type ServerServices<D> =
  | Params<D>["DecodingServices"]
  | JsonBody<D, "input">["DecodingServices"]
  | JsonBody<D, "output">["EncodingServices"];

// TypeScript can inline the private aliases behind indexed access. Direct
// references to exports of XrpcTypes would require a private import when
// a library wraps a generic client call (TS2883).

/**
 * A query takes any declared URL parameters and returns the decoded response.
 * Supply the origin unless the session provides it. The caller provides the
 * services needed to encode parameters and decode the response.
 */
export interface Query<D extends Xrpc.Query, E = never, R = never> {
  readonly options: { readonly origin: string } & ReadOptions<D>;
  readonly sessionOptions: ReadOptions<D> & {
    readonly routing?: SessionRouting;
  };
  readonly result: Effect.Effect<
    ClientOutput<D>,
    UnaryError<DeclaredCode<D>> | E,
    ReadServices<D> | R
  >;
}

/**
 * A procedure takes any declared URL parameters and request body. Supply the
 * origin unless the session provides it. The caller provides the services
 * needed by the codecs and any upload stream.
 */
export interface Procedure<
  D extends Xrpc.Procedure,
  UploadR = never,
  E = never,
  R = never,
> {
  readonly options: { readonly origin: string } & ProcedureArguments<
    D,
    StreamBody<UploadR> | BufferedBody
  >;
  readonly sessionOptions: ProcedureArguments<D, BufferedBody> & {
    readonly routing?: SessionRouting;
  };
  readonly result: Effect.Effect<
    ClientOutput<D>,
    UnaryError<DeclaredCode<D>> | E,
    ProcedureServices<D, UploadR> | R
  >;
}

/**
 * A subscription takes an origin, any declared URL parameters and an optional
 * frame tracing callback. The stream requires a WebSocket constructor and
 * the services needed to encode parameters and decode messages.
 */
export interface Subscription<D extends Xrpc.Subscription> {
  readonly options: SocketOptions<D>;
  readonly result: Stream.Stream<
    Xrpc.SubscriptionMessage<D>,
    RequestError | SubscriptionError<DeclaredCode<D>>,
    Socket.WebSocketConstructor | SubscriptionClientServices<D>
  >;
}

export type OutgoingBytes<R> = ByteStream<string, R>;

export type UploadBytes<R> =
  | OutgoingBytes<R>
  | (BufferedBody & ContentType<string>);

export type SubscriptionFrameSpan = FrameSpan;

export type SubscriptionFrameTrace<D extends Xrpc.Subscription> = FrameTrace<D>;
