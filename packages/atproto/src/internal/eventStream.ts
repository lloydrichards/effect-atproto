import { decodeAll, encode } from "@atproto/lex-cbor";
import {
  Data,
  Effect,
  Option,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
/* oxlint-disable effecttsgo/any-unknown-in-error-context -- The event interpreter erases schemas whose requirements are tracked by the public descriptors. */
import type * as Xrpc from "../Xrpc.js";

/** @internal */
export const maxFrameBytes = 8 * 1024 * 1024;

const headerSchema = Schema.Struct({
  op: Schema.Int,
  t: Schema.optionalKey(Schema.String),
});
const decodeHeader = Schema.decodeUnknownEffect(headerSchema);

/** @internal */
export const decodeErrorEnvelope = Schema.decodeUnknownEffect(
  Schema.Struct({
    error: Schema.String,
    message: Schema.optionalKey(Schema.String),
  }),
);

function isMap(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readPair(bytes: Uint8Array | string) {
  if (typeof bytes === "string")
    throw new TypeError("Expected a binary XRPC WebSocket message.");
  if (bytes.byteLength > maxFrameBytes)
    throw new RangeError("XRPC WebSocket message exceeds the size limit.");

  const values = decodeAll(bytes);
  const header = values.next();
  const payload = values.next();
  if (
    header.done ||
    payload.done ||
    !isMap(header.value) ||
    !isMap(payload.value) ||
    !values.next().done
  )
    throw new TypeError("Expected exactly two CBOR maps in an XRPC message.");
  return { header: header.value, payload: payload.value };
}

class FrameDecodingError extends Data.TaggedError("XrpcFrameDecodingError")<{
  readonly cause: unknown;
}> {}

/** @internal */
export const readFrame = Effect.fnUntraced(function* (
  bytes: Uint8Array | string,
) {
  const pair = yield* Effect.try({
    try: () => readPair(bytes),
    catch: (cause) => new FrameDecodingError({ cause }),
  });
  const header = yield* decodeHeader(pair.header);
  if (header.op === -1) {
    const error = yield* decodeErrorEnvelope(pair.payload);
    return Option.some({ _tag: "Error" as const, ...error });
  }
  if (header.op !== 1) return Option.none();
  if (!header.t)
    return yield* new FrameDecodingError({
      cause: new TypeError("Missing XRPC message type."),
    });
  return Option.some({
    _tag: "Message" as const,
    type: header.t,
    payload: pair.payload,
  });
});

/** @internal */
export function messageSchema(
  schemas: Xrpc.SubscriptionOptions["message"],
  tag: string,
) {
  if (!Text.startsWith(tag, "#")) return Option.none();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The preceding check proves the template literal key shape.
  return Rec.get(schemas, tag as `#${string}`);
}

function writePair(
  header: { readonly op: number; readonly t?: string },
  payload: unknown,
) {
  if (!isMap(payload))
    throw new TypeError("Expected a CBOR map for the XRPC payload.");
  const first = encode(header);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The AT Protocol codec checks the contents of the encoded map.
  const second = encode(payload as Parameters<typeof encode>[0]);
  const size = first.byteLength + second.byteLength;
  if (size > maxFrameBytes)
    throw new RangeError("XRPC WebSocket message exceeds the size limit.");
  const frame = new Uint8Array(size);
  frame.set(first);
  frame.set(second, first.byteLength);
  return frame;
}

class FrameEncodingError extends Data.TaggedError("XrpcFrameEncodingError")<{
  readonly cause: unknown;
}> {}

/** @internal */
export const writeMessage = Effect.fnUntraced(function* (
  endpoint: Xrpc.Subscription,
  message: Xrpc.SubscriptionMessage<Xrpc.Subscription>,
) {
  const schema = messageSchema(endpoint.message, message._tag);
  if (Option.isNone(schema))
    return yield* new FrameEncodingError({
      cause: new TypeError("Unknown XRPC message type."),
    });
  const payload = yield* Schema.encodeUnknownEffect(schema.value)(
    message.payload,
  ).pipe(Effect.mapError((cause) => new FrameEncodingError({ cause })));
  return yield* Effect.try({
    try: () => writePair({ op: 1, t: message._tag }, payload),
    catch: (cause) => new FrameEncodingError({ cause }),
  });
});

/** @internal */
export const writeError = (code: string, message?: string) =>
  writePair(
    { op: -1 },
    {
      error: code,
      ...(message === undefined ? {} : { message }),
    },
  );
