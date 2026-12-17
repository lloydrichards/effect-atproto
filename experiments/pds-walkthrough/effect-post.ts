import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import {
  type FetchRequest,
  didUrl,
  handleUrl,
  listUrl,
  pdsFromDocument,
  postCollection,
  recordKey,
  recordUrl,
  requireRecordUri,
} from "./route.js";

const DidDocument = Schema.Struct({
  id: Schema.String,
  alsoKnownAs: Schema.Array(Schema.String),
  service: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      type: Schema.optionalKey(Schema.Unknown),
      serviceEndpoint: Schema.optionalKey(Schema.Unknown),
    }),
  ),
});

const Identity = Schema.Struct({ did: Schema.String });
const Records = Schema.Struct({
  records: Schema.Array(
    Schema.Struct({
      uri: Schema.String,
    }),
  ),
});
const Post = Schema.Struct({
  uri: Schema.String,
  cid: Schema.optionalKey(Schema.String),
  value: Schema.Struct({
    $type: Schema.Literal(postCollection),
    text: Schema.String,
    createdAt: Schema.String,
  }),
});

class RoutingError extends Schema.TaggedError<
  RoutingError,
  { readonly brand: unique symbol }
>()("RoutingError", {
  message: Schema.String,
}) {}

const check = <A>(checkRoute: () => A) =>
  Effect.try({
    try: checkRoute,
    catch: (error) =>
      new RoutingError({
        message: error instanceof Error ? error.message : String(error),
      }),
  });

const readEffectPost = Effect.fnUntraced(function* (handle: string) {
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const getJson = <A, I, R>(url: URL, schema: Schema.Codec<A, I, R>) =>
    client.get(url, { headers: { accept: "application/json" } }).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    );

  const { did } = yield* getJson(handleUrl(handle), Identity);

  const documentUrl = yield* check(() => didUrl(did));
  const document = yield* getJson(documentUrl, DidDocument);
  const pds = yield* check(() => pdsFromDocument(did, handle, document));

  const { records } = yield* getJson(listUrl(pds, did), Records);
  const rkey = yield* check(() => recordKey(did, records[0]?.uri));

  const post = yield* getJson(recordUrl(pds, did, rkey), Post);
  yield* check(() => requireRecordUri(post.uri, did, rkey));
  return { handle, did, pds, rkey, post };
});

export function runEffectPost(handle: string, request: FetchRequest = fetch) {
  return readEffectPost(handle).pipe(
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This is the report's Effect runtime entry point.
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, request),
    Effect.runPromiseExit,
  );
}
