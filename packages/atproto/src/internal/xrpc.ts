import { type Schema, type Scope, type Stream, String as Text } from "effect";
/* oxlint-disable effecttsgo/unstable-api-usage -- Handler input exposes the read failure from the version-pinned Effect HTTP server request. */
import type { HttpServerError } from "effect/http";
import type * as Xrpc from "../Xrpc.js";
import type * as XrpcBody from "../XrpcBody.js";

export type Endpoint = Xrpc.Query | Xrpc.Procedure;
export type Operation = Endpoint | Xrpc.Subscription;

type Field<D, K extends PropertyKey> = K extends keyof D ? D[K] : never;
type JsonBody<D, K extends "input" | "output"> = Extract<
  Field<D, K>,
  XrpcBody.Json<Schema.Top>
>["schema"];
type ByteDescriptor<D, K extends "input" | "output"> = Extract<
  Field<D, K>,
  XrpcBody.Bytes<string>
>;
type Params<D> = Extract<Field<D, "params">, Schema.Top>;

type WhenDefined<S, K extends string, A> = [S] extends [never]
  ? { readonly [P in K]?: never }
  : { readonly [P in K]: A };

type OutgoingBytes<MediaType extends string, R> = {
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

export type CallOptions<D, R> = { readonly origin: string } & WhenDefined<
  Params<D>,
  "params",
  Params<D>["~type.make.in"]
> &
  SendInput<D, R>;

/** @internal */
export type SubscriptionOptions<D> = { readonly origin: string } & WhenDefined<
  Params<D>,
  "params",
  Params<D>["~type.make.in"]
>;

type MessageSchema<D extends Xrpc.Subscription> =
  D["message"][keyof D["message"] & `#${string}`];

/** @internal */
export type SubscriptionClientServices<D extends Xrpc.Subscription> =
  | Params<D>["EncodingServices"]
  | MessageSchema<D>["DecodingServices"];

/** @internal */
export type SubscriptionServerServices<D> = D extends Xrpc.Subscription
  ? MessageSchema<D>["EncodingServices"]
  : never;

export type HandlerRequest<D> = WhenDefined<
  Params<D>,
  "params",
  Params<D>["Type"]
> &
  ([ByteDescriptor<D, "input">] extends [never]
    ? WhenDefined<JsonBody<D, "input">, "input", JsonBody<D, "input">["Type"]>
    : { readonly input: XrpcBody.ByteBody<HttpServerError.HttpServerError> });

type BufferedOutput<D> = [JsonBody<D, "output">] extends [never]
  ? void
  : JsonBody<D, "output">["Type"];

export type ClientOutput<D, ReadError> = [ByteDescriptor<D, "output">] extends [
  never,
]
  ? BufferedOutput<D>
  : XrpcBody.ByteBody<ReadError>;

export type HandlerOutput<D, BodyR> = [ByteDescriptor<D, "output">] extends [
  never,
]
  ? BufferedOutput<D>
  : OutgoingBytes<ByteDescriptor<D, "output">["mediaType"], BodyR>;

export type ErrorCode<D> = Extract<
  Field<D, "errors">,
  ReadonlyArray<string>
>[number];

export type UploadReadError<D> = [ByteDescriptor<D, "input">] extends [never]
  ? never
  : HttpServerError.HttpServerError;

export type ClientServices<D, R> =
  | Params<D>["EncodingServices"]
  | JsonBody<D, "input">["EncodingServices"]
  | JsonBody<D, "output">["DecodingServices"]
  | ([ByteDescriptor<D, "input">] extends [never] ? never : R)
  | ([ByteDescriptor<D, "output">] extends [never] ? never : Scope.Scope);

export type ServerServices<D> =
  | Params<D>["DecodingServices"]
  | JsonBody<D, "input">["DecodingServices"]
  | JsonBody<D, "output">["EncodingServices"];

export const jsonMediaType = "application/json";

const nsidPattern =
  /^(?=.{1,253}\.[A-Za-z][A-Za-z0-9]{0,62}$)[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+\.[A-Za-z][A-Za-z0-9]{0,62}$/;

export const isNsid = (nsid: string) => nsidPattern.exec(nsid)?.[0] === nsid;

export const path = (nsid: string): `/xrpc/${string}` => `/xrpc/${nsid}`;

export const responseMediaType = (contentType: string | undefined) =>
  contentType === undefined
    ? undefined
    : Text.toLowerCase(Text.trim(Text.split(contentType, ";")[0]));
