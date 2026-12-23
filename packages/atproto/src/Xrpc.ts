/**
 * Define an XRPC endpoint once and share its descriptor between client
 * and server. Use {@link query} for GET, {@link procedure} for POST, and
 * {@link subscription} for a WebSocket event stream.
 *
 * A descriptor names the operation by NSID and carries its schemas.
 * Pass it to {@link XrpcClient} to call a server or to {@link XrpcGroup.make}
 * to register it with your own handlers.
 *
 * ## Quickstart
 *
 * **Example** (Read a profile with a custom response schema)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc, XrpcBody, XrpcClient } from "effect-atproto";
 *
 * const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
 *   params: Schema.Struct({ actor: Schema.String }),
 *   output: XrpcBody.json(Schema.Struct({
 *     handle: Schema.String,
 *     followersCount: Schema.optionalKey(Schema.Int),
 *   })),
 * });
 *
 * const profile = (actor: string) =>
 *   XrpcClient.use((client) =>
 *     client.query(getProfile, {
 *       origin: "https://public.api.bsky.app",
 *       params: { actor },
 *     }),
 *   );
 * ```
 */

import { invalidDefinition } from "./internal/definition.js";
import { Data, Record as Rec, type Schema, type Types } from "effect";
import type * as XrpcBody from "./XrpcBody.js";

/**
 * The URL parameters, success body and declared error names of a GET
 * request. Use `satisfies Xrpc.QueryOptions` on a reusable object to
 * keep its concrete schemas available to {@link query}.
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
 * The URL parameters, request body, success body and declared error names
 * of a POST request. {@link procedure} accepts `params` and `input` together
 * when the endpoint takes both query parameters and a body.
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
 * The opening request's URL parameters, message schemas and declared
 * terminal errors for a WebSocket stream. Each key in `message` identifies
 * one kind of event that {@link subscription} can decode.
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
 * A GET descriptor created by {@link query}. Its `params` schema determines
 * the query arguments and its `output` determines the result of
 * {@link XrpcClient.query}.
 */
export type Query<
  Nsid extends string = string,
  Options extends QueryOptions = QueryOptions,
> = Descriptor<Options, QueryOptions> &
  Data.TaggedEnum.Value<OperationIdentity<Nsid>, "Query">;

/**
 * A POST descriptor created by {@link procedure}. Its `input` and `output`
 * independently describe the request and response bodies for
 * {@link XrpcClient.procedure}.
 */
export type Procedure<
  Nsid extends string = string,
  Options extends ProcedureOptions = ProcedureOptions,
> = Descriptor<Options, ProcedureOptions> &
  Data.TaggedEnum.Value<OperationIdentity<Nsid>, "Procedure">;

/**
 * A WebSocket descriptor created by {@link subscription}. Use its type
 * with {@link SubscriptionMessage} to describe an event received from
 * {@link XrpcClient.subscribe} or produced by a server handler.
 */
export type Subscription<
  Nsid extends string = string,
  Options extends SubscriptionOptions = SubscriptionOptions,
> = Descriptor<Options, SubscriptionOptions> &
  Data.TaggedEnum.Value<OperationIdentity<Nsid>, "Subscription">;

/**
 * A decoded event from a subscription's message map. Narrow on `_tag` to
 * select the matching `payload` type. The tag includes the leading `#`.
 *
 * **Example** (Distinguish a new note from a deletion)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc } from "effect-atproto";
 *
 * const events = Xrpc.subscription("com.example.notes.events", {
 *   message: {
 *     "#created": Schema.Struct({ text: Schema.String }),
 *     "#deleted": Schema.Struct({ id: Schema.String }),
 *   },
 * });
 *
 * const describe = (event: Xrpc.SubscriptionMessage<typeof events>) =>
 *   event._tag === "#created"
 *     ? event.payload.text
 *     : `Deleted note ${event.payload.id}`;
 * ```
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
 * Define a GET request for a literal NSID. Use a flat `params` struct
 * for URL fields and {@link XrpcBody.json} or {@link XrpcBody.bytes} for the
 * response. Omit `output` for an empty response.
 *
 * **Details**
 *
 * The encoded fields can be strings, booleans, integers or nonempty
 * arrays of one of those kinds. Each array element gets its own URL key.
 *
 * **Gotchas**
 *
 * An empty parameter array fails before dispatch. Make the field optional
 * and omit it when no filter applies.
 *
 * **Example** (Search by repeated tags)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc, XrpcBody } from "effect-atproto";
 *
 * const options = {
 *   params: Schema.Struct({
 *     tag: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
 *   }),
 *   output: XrpcBody.json(Schema.Struct({ ids: Schema.Array(Schema.String) })),
 * } satisfies Xrpc.QueryOptions;
 *
 * const search = Xrpc.query("com.example.notes.search", options);
 * ```
 */
export const query = <
  const Nsid extends string,
  const Options extends QueryOptions,
>(
  nsid: Nsid,
  options: Options & ConcreteOptions<Options>,
): Query<Nsid, Options> => ({ ...options, ...queryIdentity({ nsid }) });

/**
 * Define a POST request for a literal NSID. Omit `input` for a bodyless
 * request or `output` for an empty success response. Supply `errors` to
 * declare failures that {@link XrpcServer.handlers} maps to HTTP statuses.
 *
 * **Gotchas**
 *
 * Choose between complete descriptors when the body kind varies.
 * A union of JSON and byte descriptors in a single field leaves the
 * client and server without a definite codec.
 *
 * **Example** (Declare a JSON request with an empty success response)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc, XrpcBody } from "effect-atproto";
 *
 * const createNote = Xrpc.procedure("com.example.notes.create", {
 *   input: XrpcBody.json(Schema.Struct({
 *     id: Schema.String,
 *     text: Schema.String,
 *   })),
 *   errors: ["NoteAlreadyExists"],
 * });
 * ```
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
 * Define a WebSocket event stream with one map from wire tags to payload
 * schemas. Pass the descriptor to {@link XrpcClient.subscribe} to receive
 * a stream of {@link SubscriptionMessage} values.
 *
 * **Gotchas**
 *
 * A tag must start with `#` followed by at least one character. Whitespace
 * and additional `#` characters are invalid. The constructor throws a
 * `TypeError` for malformed tags. If the map varies at runtime, choose
 * between complete subscriptions.
 *
 * **Example** (Subscribe after a saved sequence number)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc, XrpcClient } from "effect-atproto";
 *
 * const events = Xrpc.subscription("com.example.notes.events", {
 *   params: Schema.Struct({ cursor: Schema.Int }),
 *   message: {
 *     "#created": Schema.Struct({ seq: Schema.Int, text: Schema.String }),
 *   },
 * });
 *
 * const resume = (client: XrpcClient["Service"], origin: string, cursor: number) =>
 *   client.subscribe(events, { origin, params: { cursor } });
 * ```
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
