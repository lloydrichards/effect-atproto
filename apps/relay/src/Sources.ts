/** Decode the Relay's account bindings before opening the database or sockets. */
import { parseDidKey } from "@atproto/crypto";
import { Syntax } from "@effect-atproto/core";
import { Array as Arr, Data, Effect, Option, Schema } from "effect";

const parseKey = Option.liftThrowable(parseDidKey);
const decodeUrl = Schema.decodeUnknownEffect(Schema.URLFromString);

const Source = Schema.Struct({
  origin: Schema.String,
  did: Syntax.Did,
  signingKey: Schema.optionalKey(Schema.String),
  migrationOrigins: Schema.optionalKey(Schema.Array(Schema.String)),
});

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.NonEmptyArray(Source)),
);

class RelayConfigError extends Data.TaggedError("RelayConfigError")<{
  readonly message: string;
  readonly cause?: Schema.SchemaError;
}> {}

const normalizeOrigin = Effect.fnUntraced(function* (origin: string) {
  const url = yield* decodeUrl(origin).pipe(
    Effect.mapError(
      (cause) =>
        new RelayConfigError({
          cause,
          message: "Each PDS needs an absolute HTTP(S) origin.",
        }),
    ),
  );

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.href !== url.origin + "/"
  )
    return yield* new RelayConfigError({
      message:
        "PDS origins must have no path, credentials, query, or fragment.",
    });

  return url.origin;
});

const normalizeSource = Effect.fn("Relay.normalizeSource")(function* (
  source: typeof Source.Type,
) {
  const origin = yield* normalizeOrigin(source.origin);
  const signingKey = source.signingKey;

  if (signingKey !== undefined && source.migrationOrigins?.length)
    return yield* new RelayConfigError({
      message: "Pinned accounts cannot follow DID-directed migrations.",
    });

  if (signingKey !== undefined && Option.isNone(parseKey(signingKey)))
    return yield* new RelayConfigError({
      message: "Pinned public signing keys must be valid key DIDs.",
    });

  if (!source.migrationOrigins) return { ...source, origin };

  const migrationOrigins = yield* Effect.forEach(
    source.migrationOrigins,
    normalizeOrigin,
  );

  return { ...source, origin, migrationOrigins };
});

/** Accept one or more DIDs per PDS, with one trusted origin per DID. */
export const decodeSources = Effect.fn("Relay.decodeSources")(function* (
  json: string,
) {
  const decoded = yield* decode(json);
  const sources = yield* Effect.forEach(decoded, normalizeSource);

  if (
    Arr.dedupe(Arr.map(sources, (source) => source.did)).length !==
    sources.length
  )
    return yield* new RelayConfigError({
      message: "Each account DID must appear only once.",
    });

  return sources;
});
