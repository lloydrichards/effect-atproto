/**
 * Defines body descriptors for shared XRPC contracts. Use {@link json} for
 * schema-validated JSON and {@link bytes} for a stream of byte chunks.
 */
import { invalidDefinition } from "./internal/definition.js";
import { Data, type Schema, type Stream } from "effect";
import { isMediaPattern } from "./internal/bytes.js";

/**
 * A JSON body with its concrete Effect schema.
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
 * Describe a JSON body that the client and server validate using the same schema.
 */
export const json = <S extends Schema.Top>(schema: S): Json<S> =>
  jsonBody<S>({ schema });

/**
 * A byte body with an exact media type, a type wildcard such as `image/*`,
 * or the all-types wildcard.
 */
export interface Bytes<MediaType extends string> extends Data.TaggedEnum<{
  Bytes: object;
}> {
  readonly mediaType: MediaType;
}

/**
 * Describe a byte stream and the media type it accepts. An outgoing wildcard
 * body supplies a concrete type at the call or handler boundary.
 */
export const bytes = <const MediaType extends string>(
  mediaType: MediaType,
): Bytes<MediaType> => {
  if (!isMediaPattern(mediaType))
    return invalidDefinition("Invalid XRPC byte body media type.");

  return byteBody<MediaType>({ mediaType });
};

/**
 * An opened byte body together with its actual Content-Type and optional
 * reported Content-Length. Consume the body once within its owning scope.
 */
export interface ByteBody<E = never, R = never> {
  readonly body: Stream.Stream<Uint8Array, E, R>;
  readonly contentType: string;
  readonly contentLength?: number;
}
