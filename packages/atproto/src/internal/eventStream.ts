import {
  decode,
  encode,
  isMap,
  isText,
  prepareMap,
  readFirst,
} from "./cbor.js";
import { Data, Effect, Option, Predicate, Record as Rec, Schema } from "effect";
import type * as Xrpc from "../Xrpc.js";

/** @internal */
export const maxFrameBytes = 8 * 1024 * 1024;

const headerSchema = Schema.Struct({
  op: Schema.Int,
  t: Schema.optionalKey(Schema.String),
});

const decodeHeader = Schema.decodeUnknownEffect(headerSchema);

/** @internal */
export const isMessageTag = Schema.is(
  Schema.TemplateLiteral(["#", Schema.String]),
);

/** @internal */
export const decodeErrorEnvelope = Schema.decodeUnknownEffect(
  Schema.Struct({
    error: Schema.String,
    message: Schema.optionalKey(Schema.String),
  }),
);

function readPair(bytes: Uint8Array | string) {
  if (Predicate.isString(bytes))
    throw new TypeError("Expected a binary XRPC WebSocket message.");

  if (bytes.byteLength > maxFrameBytes)
    throw new RangeError("XRPC WebSocket message exceeds the size limit.");

  const [header, rest] = readFirst(bytes);
  const payload = decode(rest);

  if (!isMap(header) || !isMap(payload))
    throw new TypeError("Expected exactly two CBOR maps in an XRPC message.");

  return { header, payload };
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
export function messageSchema<S extends Schema.Top>(
  schemas: Readonly<Record<`#${string}`, S>>,
  tag: `#${string}`,
) {
  return Rec.get(schemas, tag);
}

function writePair(
  header: { readonly op: number; readonly t?: string },
  payload: Uint8Array,
) {
  if (header.t !== undefined && !isText(header.t))
    throw new TypeError("Invalid XRPC message tag.");
  const first = encode(header);
  const size = first.byteLength + payload.byteLength;

  if (size > maxFrameBytes)
    throw new RangeError("XRPC WebSocket message exceeds the size limit.");
  const frame = new Uint8Array(size);
  frame.set(first);
  frame.set(payload, first.byteLength);

  return frame;
}

class FrameEncodingError extends Data.TaggedError("XrpcFrameEncodingError")<{
  readonly cause: unknown;
}> {}

/** @internal */
export const writeMessage = Effect.fnUntraced(function* <S extends Schema.Top>(
  schemas: Readonly<Record<`#${string}`, S>>,
  message: Xrpc.SubscriptionMessage<Xrpc.Subscription>,
) {
  const schema = messageSchema(schemas, message._tag);

  if (Option.isNone(schema))
    return yield* new FrameEncodingError({
      cause: new TypeError("Unknown XRPC message type."),
    });

  const payload = yield* Schema.encodeUnknownEffect(schema.value)(
    message.payload,
  ).pipe(
    Effect.flatMap(prepareMap),
    Effect.mapError((cause) => new FrameEncodingError({ cause })),
  );

  return yield* Effect.try({
    // Event payloads support signed 64-bit integers and omit undefined fields.
    try: () => writePair({ op: 1, t: message._tag }, encode(payload, "event")),
    catch: (cause) => new FrameEncodingError({ cause }),
  });
});

/** @internal */
export const writeError = (code: string, message?: string) => {
  if (!isText(code) || (message !== undefined && !isText(message)))
    throw new TypeError("Invalid XRPC error payload.");

  const payload =
    message === undefined ? { error: code } : { error: code, message };

  return writePair({ op: -1 }, encode(payload));
};
