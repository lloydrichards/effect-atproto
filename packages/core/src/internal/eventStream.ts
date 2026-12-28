import {
  decode,
  encode,
  isMap,
  isText,
  prepareMap,
  readFirst,
} from "./cbor.js";
import {
  ByteSize,
  Data,
  Effect,
  Option,
  Predicate,
  Record as Rec,
  Schema,
} from "effect";
import type * as Xrpc from "../Xrpc.js";

/** @internal */
export const maxFrameBytes = ByteSize.toNumberUnsafe(ByteSize.mebibytes(8));

const decodeHeader = Schema.decodeUnknownEffect(
  Schema.Struct({
    op: Schema.Int,
    t: Schema.optionalKey(Schema.String),
  }),
);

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

class FrameDecodingError extends Data.TaggedError("XrpcFrameDecodingError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** @internal */
export const readFrame = Effect.fnUntraced(function* (
  bytes: Uint8Array | string,
) {
  if (Predicate.isString(bytes))
    return yield* new FrameDecodingError({
      message: "Expected a binary XRPC WebSocket message.",
    });

  if (bytes.byteLength > maxFrameBytes)
    return yield* new FrameDecodingError({
      message: "XRPC WebSocket message exceeds the size limit.",
    });

  const [first, rest] = yield* readFirst(bytes).pipe(
    Effect.mapError(
      (cause) =>
        new FrameDecodingError({ message: "Invalid XRPC frame.", cause }),
    ),
  );

  const payload = yield* decode(rest).pipe(
    Effect.mapError(
      (cause) =>
        new FrameDecodingError({ message: "Invalid XRPC frame.", cause }),
    ),
  );

  if (!isMap(first) || !isMap(payload))
    return yield* new FrameDecodingError({
      message: "Expected exactly two CBOR maps in an XRPC message.",
    });

  const header = yield* decodeHeader(first);

  if (header.op === -1) {
    const error = yield* decodeErrorEnvelope(payload);

    return Option.some({ _tag: "Error" as const, ...error });
  }

  if (header.op !== 1) return Option.none();

  if (!header.t)
    return yield* new FrameDecodingError({
      message: "Missing XRPC message type.",
    });

  return Option.some({
    _tag: "Message" as const,
    type: header.t,
    payload,
  });
});

class FrameEncodingError extends Data.TaggedError("XrpcFrameEncodingError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const writePair = Effect.fnUntraced(function* (
  header: { readonly op: number; readonly t?: string },
  payload: Uint8Array,
) {
  if (header.t !== undefined && !isText(header.t))
    return yield* new FrameEncodingError({
      message: "Invalid XRPC message tag.",
    });

  const first = yield* encode(header).pipe(
    Effect.mapError(
      (cause) =>
        new FrameEncodingError({ message: "Invalid XRPC payload.", cause }),
    ),
  );

  const size = first.byteLength + payload.byteLength;

  if (size > maxFrameBytes)
    return yield* new FrameEncodingError({
      message: "XRPC WebSocket message exceeds the size limit.",
    });

  const frame = new Uint8Array(size);
  frame.set(first);
  frame.set(payload, first.byteLength);

  return frame;
});

/** @internal */
export const writeMessage = Effect.fnUntraced(function* <S extends Schema.Top>(
  schemas: Readonly<Record<`#${string}`, S>>,
  message: Xrpc.SubscriptionMessage<Xrpc.Subscription>,
) {
  const schema = Rec.get(schemas, message._tag);

  if (Option.isNone(schema))
    return yield* new FrameEncodingError({
      message: "Unknown XRPC message type.",
    });

  const payload = yield* Schema.encodeUnknownEffect(schema.value)(
    message.payload,
  ).pipe(
    Effect.flatMap(prepareMap),
    // Events support signed 64-bit integers and omit undefined fields.
    Effect.flatMap((value) => encode(value, "event")),
    Effect.mapError(
      (cause) =>
        new FrameEncodingError({ message: "Invalid XRPC payload.", cause }),
    ),
  );

  return yield* writePair({ op: 1, t: message._tag }, payload);
});

/** @internal */
export const writeError = Effect.fnUntraced(function* (
  code: string,
  message?: string,
) {
  if (!isText(code) || (message !== undefined && !isText(message)))
    return yield* new FrameEncodingError({
      message: "Invalid XRPC error payload.",
    });

  const payload =
    message === undefined ? { error: code } : { error: code, message };

  const bytes = yield* encode(payload).pipe(
    Effect.mapError(
      (cause) =>
        new FrameEncodingError({ message: "Invalid XRPC payload.", cause }),
    ),
  );

  return yield* writePair({ op: -1 }, bytes);
});
