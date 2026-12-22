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
import type * as Xrpc from "./Xrpc.js";
import type * as XrpcBody from "./XrpcBody.js";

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
export type SingleOperation<D extends Operation> = D &
  (string extends D["nsid"]
    ? never
    : true extends Types.IsUnion<D> | Types.IsUnion<D["nsid"]>
      ? never
      : D);

type Field<D, K extends PropertyKey, Missing = never> = D extends unknown
  ? K extends keyof D
    ? D[K]
    : Missing
  : never;

type JsonBody<D, K extends "input" | "output"> = Extract<
  Field<D, K>,
  XrpcBody.Json<Schema.Top>
>["schema"];

type ByteDescriptor<D, K extends "input" | "output"> = Extract<
  Field<D, K>,
  XrpcBody.Bytes<string>
>;

type Params<D> = Extract<Field<D, "params">, Schema.Top>;

/**
 * The caller input the parameter schema accepts before encoding.
 */
export type ParamsInput<D> = Params<D>["~type.make.in"];

type WhenDefined<S, K extends string, A> = [S] extends [never]
  ? { readonly [P in K]?: never }
  : { readonly [P in K]: A };

/**
 * Supply a byte stream and its services. A wildcard descriptor requires
 * a concrete content type, while a fixed descriptor supplies its own.
 */
export type OutgoingBytes<MediaType extends string, R> = {
  readonly body: Stream.Stream<Uint8Array, unknown, R>;
  readonly contentLength?: number;
} & (string extends MediaType
  ? { readonly contentType?: string }
  : MediaType extends `${string}/*`
    ? { readonly contentType: string }
    : { readonly contentType?: never });

type SendInput<D, R> = [ByteDescriptor<D, "input">] extends [never]
  ? WhenDefined<JsonBody<D, "input">, "input", JsonBody<D, "input">["Type"]>
  : {
      readonly input: OutgoingBytes<ByteDescriptor<D, "input">["mediaType"], R>;
    };

type ArgumentsFor<D, R> = WhenDefined<Params<D>, "params", ParamsInput<D>> &
  SendInput<D, R>;

/**
 * Call arguments must be valid for every possible endpoint. A session-bound
 * client takes these options and supplies the destination itself.
 */
export type EndpointOptions<D, R> =
  Types.IsUnion<D> extends true
    ? Types.UnionToIntersection<
        D extends unknown ? ArgumentsFor<D, R> : never
      > &
        object
    : ArgumentsFor<D, R>;

/**
 * The destination, query parameters, and request body for a unary call.
 */
export type CallOptions<D, R> = { readonly origin: string } & EndpointOptions<
  D,
  R
>;

/**
 * A frame span's name, causal parent, and tracing attributes. The transport
 * records the appropriate span kind and timing at the frame boundary.
 */
export interface SubscriptionFrameSpan {
  readonly name: string;
  readonly parent: Tracer.AnySpan;
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * Select tracing metadata for a decoded subscription message. Return
 * None to skip tracing this frame.
 */
export type SubscriptionFrameTrace<D extends Xrpc.Subscription> = (
  message: Xrpc.SubscriptionMessage<D>,
) => Effect.Effect<Option.Option<SubscriptionFrameSpan>>;

/**
 * The destination, query parameters, and optional frame tracing for a WebSocket subscription.
 */
export type SubscriptionOptions<D extends Xrpc.Subscription> = {
  readonly origin: string;
  /** Correlate the decoding of each valid frame using its decoded message. */
  readonly traceFrame?: SubscriptionFrameTrace<D>;
} & NoInfer<EndpointOptions<D, never>>;

type MessageSchema<D extends Xrpc.Subscription> = D extends Xrpc.Subscription
  ? D["message"][keyof D["message"] & `#${string}`]
  : never;

/**
 * Services needed to encode parameters and decode incoming messages.
 * The subscription owns the scopes used by both codecs.
 */
export type SubscriptionClientServices<D extends Xrpc.Subscription> = Exclude<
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
    : { readonly input: XrpcBody.ByteBody<RequestReadError> });

type BodyValue<Body, Bytes, Empty = void> =
  Body extends XrpcBody.Json<infer S>
    ? S["Type"]
    : Body extends XrpcBody.Bytes<string>
      ? Bytes
      : Empty;

/**
 * The result a unary client call returns, including any streaming body.
 */
export type ClientOutput<D, ReadError> = BodyValue<
  Field<D, "output", undefined>,
  XrpcBody.ByteBody<ReadError>
>;

/**
 * The value a unary handler returns for the declared response body.
 */
export type HandlerOutput<D, BodyR> = BodyValue<
  Field<D, "output", undefined>,
  OutgoingBytes<ByteDescriptor<D, "output">["mediaType"], BodyR>
>;

/**
 * The endpoint error codes declared in the descriptor.
 */
export type ErrorCode<D> = Extract<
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
export type ClientServices<D, R> =
  | Params<D>["EncodingServices"]
  | JsonBody<D, "input">["EncodingServices"]
  | JsonBody<D, "output">["DecodingServices"]
  | ([ByteDescriptor<D, "input">] extends [never]
      ? never
      : Exclude<R, Scope.Scope>)
  | ([ByteDescriptor<D, "output">] extends [never] ? never : Scope.Scope);

/**
 * Services needed to decode a unary request and encode its response.
 */
export type ServerServices<D> =
  | Params<D>["DecodingServices"]
  | JsonBody<D, "input">["DecodingServices"]
  | JsonBody<D, "output">["EncodingServices"];
