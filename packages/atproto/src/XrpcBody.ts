/**
 * Describe the HTTP bodies exchanged by an XRPC client and server.
 * Use {@link json} for a schema-validated JSON value or {@link bytes} to
 * transfer a stream of byte chunks.
 *
 * A procedure can accept one body kind and return another. Omit `input`
 * or `output` on the endpoint when that side of the exchange has no body.
 *
 * ## Quickstart
 *
 * **Example** (Upload a PNG and decode the server's receipt)
 *
 * ```ts
 * import { Schema, Stream } from "effect";
 * import { Xrpc, XrpcBody, XrpcClient } from "effect-atproto";
 *
 * const upload = Xrpc.procedure("com.example.images.upload", {
 *   input: XrpcBody.bytes("image/png"),
 *   output: XrpcBody.json(Schema.Struct({ id: Schema.String })),
 * });
 *
 * const send = (origin: string, png: Uint8Array) =>
 *   XrpcClient.use((client) =>
 *     client.procedure(upload, {
 *       origin,
 *       input: { body: Stream.make(png), contentLength: png.byteLength },
 *     }),
 *   );
 * ```
 */

import { invalidDefinition } from "./internal/definition.js";
import { Data, type Schema, type Stream } from "effect";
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
 * Supply the services for the opposite directions to {@link XrpcServer.handlers}.
 *
 * **Example** (Read a numeric value sent as a string)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { XrpcBody } from "effect-atproto";
 *
 * const receipt = XrpcBody.json(Schema.Struct({
 *   size: Schema.FiniteFromString,
 * }));
 *
 * const { size } = Schema.decodeUnknownSync(receipt.schema)({ size: "42" });
 * // size is the number 42
 * ```
 */
export const json = <S extends Schema.Top>(schema: S): Json<S> =>
  jsonBody<S>({ schema });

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
 * import { Xrpc, XrpcBody, XrpcGroup, XrpcServer } from "effect-atproto";
 *
 * const avatar = Xrpc.query("com.example.images.avatar", {
 *   output: XrpcBody.bytes("image/*"),
 * });
 * const images = XrpcGroup.make("images", avatar);
 *
 * const serveAvatar = (jpeg: Uint8Array) =>
 *   XrpcServer.handlers(images, (builder) =>
 *     builder.handle(avatar, () =>
 *       Effect.succeed({ contentType: "image/jpeg", body: Stream.make(jpeg) }),
 *     ),
 *   );
 * ```
 */
export const bytes = <const MediaType extends string>(
  mediaType: MediaType,
): Bytes<MediaType> => {
  if (!isMediaPattern(mediaType))
    return invalidDefinition("Invalid XRPC byte body media type.");

  return byteBody<MediaType>({ mediaType });
};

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
 * import type { ByteBody } from "effect-atproto";
 *
 * const countBytes = <E, R>(input: ByteBody<E, R>) =>
 *   Stream.runFold(input.body, () => 0, (total, chunk) => total + chunk.byteLength);
 * ```
 */
export interface ByteBody<E = never, R = never> {
  readonly body: Stream.Stream<Uint8Array, E, R>;
  readonly contentType: string;
  readonly contentLength?: number;
}
