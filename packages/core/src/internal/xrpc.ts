import { Schema, String as Text } from "effect";
import type * as Xrpc from "../Xrpc.js";
import { Nsid } from "../Syntax.js";

/** @internal */
export type UnaryEndpoint<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
> =
  | Xrpc.Query<string, Xrpc.QueryOptions<P, O>>
  | Xrpc.Procedure<string, Xrpc.ProcedureOptions<P, I, O>>;

/** @internal */
export type SubscriptionEndpoint<
  P extends Schema.Top,
  M extends Schema.Top,
> = Xrpc.Subscription<string, Xrpc.SubscriptionOptions<P, M>>;

/** @internal */
export const jsonMediaType = "application/json";

/** @internal */
export const isNsid = Schema.is(Nsid);

/** @internal */
export const path = (nsid: string): `/xrpc/${string}` => `/xrpc/${nsid}`;

/** @internal */
export const responseMediaType = (contentType?: string) =>
  contentType === undefined
    ? undefined
    : Text.toLowerCase(Text.trim(Text.split(contentType, ";")[0]));

/** @internal */
export const decodeErrorEnvelope = Schema.decodeUnknownEffect(
  Schema.Struct({
    error: Schema.String,
    message: Schema.optionalKey(Schema.String),
  }),
);
