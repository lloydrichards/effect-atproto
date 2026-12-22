/**
 * Defines shared XRPC contracts. Use {@link query} for GET, {@link procedure}
 * for POST, and {@link subscription} for WebSocket event streams.
 */
import { invalidDefinition } from "./internal/definition.js";
import { Data, Record as Rec, type Schema, type Types } from "effect";
import type * as XrpcBody from "./XrpcBody.js";

/**
 * The schemas and named failures of a unary XRPC query.
 */
export interface QueryOptions<
  P extends Schema.Top = Schema.Top,
  O extends Schema.Top = Schema.Top,
> {
  /** A flat struct whose encoded fields are scalars or homogeneous arrays. */
  readonly params?: P;
  /** The JSON or byte-stream success body. Omit it for a void result. */
  readonly output?: XrpcBody.Json<O> | XrpcBody.Bytes<string>;
  /** The Lexicon error names callers can handle. */
  readonly errors?: ReadonlyArray<string>;
  readonly input?: never;
}

/**
 * The request, response, and failure schemas of a unary XRPC procedure.
 */
export interface ProcedureOptions<
  P extends Schema.Top = Schema.Top,
  I extends Schema.Top = Schema.Top,
  O extends Schema.Top = Schema.Top,
> extends Omit<QueryOptions<P, O>, "input"> {
  /** The JSON or byte-stream request body. Omit it for a bodyless POST. */
  readonly input?: XrpcBody.Json<I> | XrpcBody.Bytes<string>;
}

/**
 * The parameters, message schemas, and named failures of an XRPC event stream.
 */
export interface SubscriptionOptions<
  P extends Schema.Top = Schema.Top,
  M extends Schema.Top = Schema.Top,
> extends Pick<QueryOptions<P>, "params" | "errors"> {
  /** Maps wire fragments such as `#commit` to their payload schemas. */
  readonly message: Readonly<Record<`#${string}`, M>>;
}

// Explicitly absent fields keep TypeScript from collapsing two descriptors
// with the same NSID into the one with fewer fields.
type Descriptor<Options, Fields> = Options & {
  readonly [K in Exclude<keyof Fields, keyof Options>]?: never;
};

/**
 * A GET operation shared by the XRPC client and server.
 */
export type Query<
  Nsid extends string = string,
  Options extends QueryOptions = QueryOptions,
> = Descriptor<Options, QueryOptions> &
  Data.TaggedEnum.Value<OperationIdentity<Nsid>, "Query">;

/**
 * A POST operation shared by the XRPC client and server.
 */
export type Procedure<
  Nsid extends string = string,
  Options extends ProcedureOptions = ProcedureOptions,
> = Descriptor<Options, ProcedureOptions> &
  Data.TaggedEnum.Value<OperationIdentity<Nsid>, "Procedure">;

/**
 * A WebSocket operation shared by the XRPC client and server.
 */
export type Subscription<
  Nsid extends string = string,
  Options extends SubscriptionOptions = SubscriptionOptions,
> = Descriptor<Options, SubscriptionOptions> &
  Data.TaggedEnum.Value<OperationIdentity<Nsid>, "Subscription">;

/**
 * A decoded subscription message. `_tag` selects the corresponding payload type.
 */
export type SubscriptionMessage<D extends Subscription> = D extends Subscription
  ? {
      readonly [Tag in keyof D["message"] & `#${string}`]: Schema.TaggedStruct<
        Tag,
        { readonly payload: Schema.Schema<D["message"][Tag]["Type"]> }
      >["Type"];
    }[keyof D["message"] & `#${string}`]
  : never;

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

// Choose between complete descriptors at the call site. Each interpreter
// needs one definite schema per field when it binds a single descriptor.
type SchemaField = "params" | "input" | "output" | "message";

type ConcreteOptions<Options> = true extends
  | Types.IsUnion<Options>
  | {
      [K in keyof Options & SchemaField]: Types.IsUnion<Options[K]>;
    }[keyof Options & SchemaField]
  ? never
  : Options;

/**
 * Define a GET operation with a literal NSID and concrete schemas.
 * For reusable options, use `satisfies QueryOptions` to preserve the body kind.
 */
export const query = <
  const Nsid extends string,
  const Options extends QueryOptions,
>(
  nsid: Nsid,
  options: Options & ConcreteOptions<Options>,
): Query<Nsid, Options> => ({ ...options, ...queryIdentity({ nsid }) });

/**
 * Define a POST operation with a literal NSID and concrete schemas.
 * For reusable options, use `satisfies ProcedureOptions` to preserve both body kinds.
 */
export const procedure = <
  const Nsid extends string,
  const Options extends ProcedureOptions,
>(
  nsid: Nsid,
  options: Options & ConcreteOptions<Options>,
): Procedure<Nsid, Options> => ({
  ...options,
  ...procedureIdentity({ nsid }),
});

/**
 * Define a WebSocket subscription with one concrete map of wire tags to schemas.
 * Choose between complete subscriptions when the map varies at runtime.
 */
export const subscription = <
  const Nsid extends string,
  const Options extends SubscriptionOptions,
>(
  nsid: Nsid,
  options: Options & ConcreteOptions<Options>,
): Subscription<Nsid, Options> => {
  for (const tag of Rec.keys(options.message)) {
    if (!/^#[^#\s]+$/u.test(tag))
      return invalidDefinition(
        "Expected an XRPC message type such as #commit.",
      );
  }

  return { ...options, ...subscriptionIdentity({ nsid }) };
};
