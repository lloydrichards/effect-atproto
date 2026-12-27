/**
 * Define an XRPC endpoint once and share its descriptor between client
 * and server. Use {@link query} for GET, {@link procedure} for POST, and
 * {@link subscription} for a WebSocket event stream.
 *
 * A descriptor names the operation by NSID and carries its schemas.
 * Pass it to {@link XrpcClient.query} to call a query or to {@link XrpcServer.group}
 * to register it with your own handlers.
 * To share fields, reuse the options object. A complete descriptor already
 * has an NSID and a tag and cannot serve as options for a second endpoint.
 *
 * ## Quickstart
 *
 * **Example** (Read a profile with a custom response schema)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc, XrpcClient } from "@effect-atproto/core";
 *
 * const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
 *   params: Schema.Struct({ actor: Schema.String }),
 *   output: Xrpc.json(Schema.Struct({
 *     handle: Schema.String,
 *     followersCount: Schema.optionalKey(Schema.Int),
 *   })),
 * });
 *
 * const profile = (actor: string) =>
 *   XrpcClient.query(getProfile, {
 *     origin: "https://public.api.bsky.app",
 *     params: { actor },
 *   });
 * ```
 */

import { invalidDefinition } from "./internal/definition.js";
import {
  Array as Arr,
  Data,
  Record as Rec,
  type Schema,
  SchemaAST,
  type Stream,
  Struct,
  type Types,
} from "effect";
import { isMediaPattern } from "./internal/bytes.js";

/**
 * A JSON body descriptor that retains the schema passed to {@link json}.
 * Its decoded type determines the value a client or handler works with.
 */
export interface Json<S extends Schema.Top> extends Data.TaggedEnum<{
  Json: object;
}> {
  readonly schema: S;
}

interface BodyConstructors extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Json<this["A"] & Schema.Top> | Bytes<this["A"] & string>;
}

const { Json: jsonBody, Bytes: byteBody } = Data.taggedEnum<BodyConstructors>();

/**
 * Describe an `application/json` request or response with an Effect schema.
 * The sender encodes a value and the receiver decodes the JSON using the
 * same schema.
 *
 * **Details**
 *
 * The SDK derives the wire codec with `Schema.toCodecJson`. The client
 * call needs any services used to encode requests or decode responses.
 * Supply the services for the opposite directions to {@link XrpcServer.layer}.
 * Use `Schema.Union` for a body with several valid shapes. If the schema
 * itself varies at runtime, choose between complete descriptors.
 *
 * **Example** (Read a numeric value sent as a string)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc } from "@effect-atproto/core";
 *
 * const receipt = Xrpc.json(Schema.Struct({
 *   size: Schema.FiniteFromString,
 * }));
 *
 * const { size } = Schema.decodeUnknownSync(receipt.schema)({ size: "42" });
 * // size is the number 42
 * ```
 */
export function json<S extends Schema.Top>(schema: S): Json<S> {
  return jsonBody<S>({ schema });
}

/**
 * A byte stream descriptor created by {@link bytes}. Its `mediaType`
 * sets the accepted HTTP content type. A wildcard lets the sender choose
 * a concrete type for each request or response.
 */
export interface Bytes<MediaType extends string> extends Data.TaggedEnum<{
  Bytes: object;
}> {
  readonly mediaType: MediaType;
}

/**
 * Describe a byte stream by media type. Accept one type such as `image/png`,
 * a range such as `image/*`, or a wildcard for both type and subtype.
 * An invalid pattern throws a `TypeError` when the descriptor is created.
 *
 * **Details**
 *
 * The receiver compares the type and subtype without regard to case or
 * media type parameters. A matching header describes the bytes. Validate
 * the file contents separately if your application depends on their format.
 *
 * **Gotchas**
 *
 * With a wildcard, include a matching concrete `contentType` alongside
 * the outgoing `body`. With a fixed type, omit `contentType` and the SDK
 * uses the descriptor's value.
 *
 * **Example** (Return a JPEG from an endpoint that accepts any image type)
 *
 * ```ts
 * import { Effect, Stream } from "effect";
 * import { Xrpc, XrpcServer } from "@effect-atproto/core";
 *
 * const avatar = Xrpc.query("com.example.images.avatar", {
 *   output: Xrpc.bytes("image/*"),
 * });
 * const images = XrpcServer.group("images", avatar);
 *
 * const serveAvatar = (jpeg: Uint8Array) =>
 *   XrpcServer.layer(images, (builder) =>
 *     builder.handle(avatar, () =>
 *       Effect.succeed({ contentType: "image/jpeg", body: Stream.make(jpeg) }),
 *     ),
 *   );
 * ```
 */
export function bytes<const MediaType extends string>(
  mediaType: MediaType,
): Bytes<MediaType> {
  if (!isMediaPattern(mediaType))
    return invalidDefinition("Invalid XRPC byte body media type.");

  return byteBody<MediaType>({ mediaType });
}

/**
 * A received upload or download with its byte stream, actual `Content-Type`
 * and optional reported `Content-Length`. Consume the stream once within
 * its owning scope.
 *
 * **Gotchas**
 *
 * A sender can omit the length header. To measure the transfer, count
 * the bytes you consume.
 *
 * **Example** (Count bytes without buffering the body)
 *
 * ```ts
 * import { Stream } from "effect";
 * import type { Xrpc } from "@effect-atproto/core";
 *
 * const countBytes = <E, R>(input: Xrpc.ByteBody<E, R>) =>
 *   Stream.runFold(input.body, () => 0, (total, chunk) => total + chunk.byteLength);
 * ```
 */
export interface ByteBody<E = never, R = never> {
  readonly body: Stream.Stream<Uint8Array, E, R>;
  readonly contentType: string;
  readonly contentLength?: number;
}

/**
 * The URL parameters, success body and declared error names of a GET
 * request. Use `as const satisfies Xrpc.QueryOptions` on a reusable object
 * to keep its schemas and literal error names available to {@link query}.
 */
export interface QueryOptions<
  P extends Schema.Top = Schema.Top,
  O extends Schema.Top = Schema.Top,
> {
  /** A flat struct whose encoded fields are scalars or homogeneous arrays. */
  readonly params?: P;
  /** The JSON or byte-stream success body. Omit it for a void result. */
  readonly output?: Json<O> | Bytes<string>;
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
  readonly input?: Json<I> | Bytes<string>;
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
 * import { Xrpc } from "@effect-atproto/core";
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

// A body can hide a choice in Json.schema or Bytes.mediaType. Each entry
// in a subscription's message map must also name a single schema.
type HasUnionMember<Field> = {
  [K in keyof Field]: Types.IsUnion<Field[K]>;
}[keyof Field];

type ConcreteOptions<Options> = true extends
  | Types.IsUnion<Options>
  | {
      [K in keyof Options & SchemaField]:
        | Types.IsUnion<Options[K]>
        | (K extends "params" ? false : HasUnionMember<Options[K]>);
    }[keyof Options & SchemaField]
  ? never
  : Options;

// An options type can hide excess keys on a wider value at runtime.
function checkOptions(
  options: QueryOptions | ProcedureOptions | SubscriptionOptions,
  kind: "Query" | "Procedure" | "Subscription",
) {
  const keys: ReadonlyArray<string> = Struct.keys(options);

  for (const key of keys) {
    if (
      key === "params" ||
      key === "errors" ||
      (key === "message" && kind === "Subscription") ||
      (key === "input" && kind === "Procedure") ||
      (key === "output" && kind !== "Subscription")
    )
      continue;

    invalidDefinition(`Unexpected XRPC ${kind} option: ${key}.`);
  }
}

/**
 * Define a GET request for a literal NSID. Use a flat `params` struct
 * for URL fields and {@link json} or {@link bytes} for the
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
 * import { Xrpc } from "@effect-atproto/core";
 *
 * const options = {
 *   params: Schema.Struct({
 *     tag: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
 *   }),
 *   output: Xrpc.json(Schema.Struct({ ids: Schema.Array(Schema.String) })),
 *   errors: ["InvalidTag"],
 * } as const satisfies Xrpc.QueryOptions;
 *
 * const search = Xrpc.query("com.example.notes.search", options);
 * ```
 */
export function query<
  const Nsid extends string,
  const Options extends Types.NoExcessProperties<QueryOptions, Options>,
>(
  nsid: Nsid,
  options: Options & ConcreteOptions<Options>,
): Query<Nsid, Options> {
  checkOptions(options, "Query");

  return { ...options, ...queryIdentity({ nsid }) };
}

/**
 * Define a POST request for a literal NSID. Omit `input` for a bodyless
 * request or `output` for an empty success response. Supply `errors` to
 * declare failures that {@link XrpcServer.layer} maps to HTTP statuses.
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
 * import { Xrpc } from "@effect-atproto/core";
 *
 * const createNote = Xrpc.procedure("com.example.notes.create", {
 *   input: Xrpc.json(Schema.Struct({
 *     id: Schema.String,
 *     text: Schema.String,
 *   })),
 *   errors: ["NoteAlreadyExists"],
 * });
 * ```
 */
export function procedure<
  const Nsid extends string,
  const Options extends Types.NoExcessProperties<ProcedureOptions, Options>,
>(
  nsid: Nsid,
  options: Options & ConcreteOptions<Options>,
): Procedure<Nsid, Options> {
  checkOptions(options, "Procedure");

  return { ...options, ...procedureIdentity({ nsid }) };
}

// The frame codec checks opaque and deferred schemas on each payload.
function canEncodeMap(ast: SchemaAST.AST): boolean {
  return SchemaAST.isUnion(ast)
    ? Arr.isReadonlyArrayNonEmpty(ast.types) &&
        Arr.every(ast.types, canEncodeMap)
    : SchemaAST.isObjects(ast) ||
        SchemaAST.isObjectKeyword(ast) ||
        SchemaAST.isUnknown(ast) ||
        SchemaAST.isAny(ast) ||
        SchemaAST.isDeclaration(ast) ||
        SchemaAST.isSuspend(ast);
}

/**
 * Define a WebSocket event stream with one map from wire tags to payload
 * schemas. Pass the descriptor to {@link XrpcClient.subscribe} to receive
 * a stream of {@link SubscriptionMessage} values.
 *
 * **Gotchas**
 *
 * A tag must start with `#` followed by at least one character. Whitespace
 * and additional `#` characters are invalid. The constructor throws a
 * `TypeError` for malformed tags or any schema branch known to encode
 * a non-map CBOR value. The frame codec checks each encoded payload.
 * If the tag map varies at runtime, choose between complete subscriptions.
 *
 * **Example** (Subscribe after a saved sequence number)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc, XrpcClient } from "@effect-atproto/core";
 *
 * const events = Xrpc.subscription("com.example.notes.events", {
 *   params: Schema.Struct({ cursor: Schema.Int }),
 *   message: {
 *     "#created": Schema.Struct({ seq: Schema.Int, text: Schema.String }),
 *   },
 * });
 *
 * const resume = (origin: string, cursor: number) =>
 *   XrpcClient.subscribe(events, { origin, params: { cursor } });
 * ```
 */
export function subscription<
  const Nsid extends string,
  const Options extends Types.NoExcessProperties<SubscriptionOptions, Options>,
>(
  nsid: Nsid,
  options: Options & ConcreteOptions<Options>,
): Subscription<Nsid, Options> {
  checkOptions(options, "Subscription");

  for (const [tag, schema] of Rec.toEntries(options.message)) {
    if (!/^#[^#\s]+$/u.test(tag))
      return invalidDefinition(
        "Expected an XRPC message type such as #commit.",
      );

    if (!canEncodeMap(SchemaAST.toEncoded(schema.ast)))
      return invalidDefinition(`Expected a CBOR map for XRPC message ${tag}.`);
  }

  return { ...options, ...subscriptionIdentity({ nsid }) };
}
