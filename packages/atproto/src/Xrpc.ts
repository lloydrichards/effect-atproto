/**
 * Defines shared XRPC contracts. Use {@link query} for GET, {@link procedure}
 * for POST, and {@link subscription} for WebSocket event streams.
 */
import { Data, Record as Rec, type Schema } from "effect";
import type * as XrpcBody from "./XrpcBody.js";

/**
 * The schemas and named failures of a unary XRPC query.
 */
export interface QueryOptions {
  /** A flat struct whose encoded fields are scalars or homogeneous arrays. */
  readonly params?: Schema.Top;
  /** The JSON or byte-stream success body. Omit it for a void result. */
  readonly output?: XrpcBody.Json<Schema.Top> | XrpcBody.Bytes<string>;
  /** The Lexicon error names callers can handle. */
  readonly errors?: ReadonlyArray<string>;
  readonly input?: never;
}

/**
 * The request, response, and failure schemas of a unary XRPC procedure.
 */
export interface ProcedureOptions extends Omit<QueryOptions, "input"> {
  /** The JSON or byte-stream request body. Omit it for a bodyless POST. */
  readonly input?: XrpcBody.Json<Schema.Top> | XrpcBody.Bytes<string>;
}

/**
 * The parameters, message schemas, and named failures of an XRPC event stream.
 */
export interface SubscriptionOptions extends Pick<
  QueryOptions,
  "params" | "errors"
> {
  /** Maps wire fragments such as `#commit` to their payload schemas. */
  readonly message: Readonly<Record<`#${string}`, Schema.Top>>;
}

/**
 * A GET operation shared by the XRPC client and server.
 */
export type Query<
  Nsid extends string = string,
  Options extends QueryOptions = QueryOptions,
> = Options & { readonly _tag: "Query"; readonly nsid: Nsid };

/**
 * A POST operation shared by the XRPC client and server.
 */
export type Procedure<
  Nsid extends string = string,
  Options extends ProcedureOptions = ProcedureOptions,
> = Options & { readonly _tag: "Procedure"; readonly nsid: Nsid };

/**
 * A WebSocket operation shared by the XRPC client and server.
 */
export type Subscription<
  Nsid extends string = string,
  Options extends SubscriptionOptions = SubscriptionOptions,
> = Options & { readonly _tag: "Subscription"; readonly nsid: Nsid };

/**
 * A decoded subscription message. `_tag` selects the corresponding payload type.
 */
export type SubscriptionMessage<D extends Subscription> = {
  readonly [Tag in keyof D["message"] & `#${string}`]: {
    readonly _tag: Tag;
    readonly payload: D["message"][Tag]["Type"];
  };
}[keyof D["message"] & `#${string}`];

type OperationIdentity<Nsid> = Data.TaggedEnum<{
  Query: { readonly nsid: Nsid };
  Procedure: { readonly nsid: Nsid };
  Subscription: { readonly nsid: Nsid };
}>;

interface OperationConstructors extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: OperationIdentity<this["A"]>;
}

const {
  Query: queryIdentity,
  Procedure: procedureIdentity,
  Subscription: subscriptionIdentity,
} = Data.taggedEnum<OperationConstructors>();

/**
 * Define a GET operation with a literal NSID and concrete schemas.
 */
export const query = <
  const Nsid extends string,
  const Options extends QueryOptions,
>(
  nsid: Nsid,
  options: Options,
): Query<Nsid, Options> => ({ ...options, ...queryIdentity({ nsid }) });

/**
 * Define a POST operation with a literal NSID and concrete schemas.
 */
export const procedure = <
  const Nsid extends string,
  const Options extends ProcedureOptions,
>(
  nsid: Nsid,
  options: Options,
): Procedure<Nsid, Options> => ({
  ...options,
  ...procedureIdentity({ nsid }),
});

/**
 * Define a WebSocket subscription with concrete schemas for each wire tag.
 */
export const subscription = <
  const Nsid extends string,
  const Options extends SubscriptionOptions,
>(
  nsid: Nsid,
  options: Options,
): Subscription<Nsid, Options> => {
  for (const tag of Rec.keys(options.message)) {
    if (!/^#[^#\s]+$/u.test(tag))
      throw new TypeError("Expected an XRPC message type such as #commit.");
  }

  return { ...options, ...subscriptionIdentity({ nsid }) };
};
