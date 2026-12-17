import {
  Data,
  Effect,
  Result,
  Schema,
  String as Text,
  type Stream,
} from "effect";
import {
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
import {
  HttpApi,
  HttpApiClient,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";
import {
  createRecord,
  declaredRepoError,
  errorEnvelope,
  getBlob,
  getRepo,
  json,
  origin,
  queryLabels,
  updateHandle,
  uploadBlob,
  xrpcPath,
} from "./fixtures.js";

export class XrpcRemoteError extends Data.TaggedError("XrpcRemoteError")<{
  status: number;
  retryAfter: string | undefined;
  error: string;
  detail: string | undefined;
}> {}

export class UnexpectedResponse extends Data.TaggedError("UnexpectedResponse")<{
  status: number;
  retryAfter: string | undefined;
  mediaType: string | undefined;
  reason: "error-envelope" | "media-type";
}> {}

export const checkResponse = Effect.fnUntraced(function* (
  response: HttpClientResponse.HttpClientResponse,
  expectedMediaType?: string,
) {
  const { status, headers } = response;
  const contentType = headers["content-type"];
  const mediaType =
    contentType === undefined
      ? undefined
      : Text.toLowerCase(Text.trim(Text.split(contentType, ";")[0]));
  const retryAfter = headers["retry-after"];
  if (status !== 200) {
    const envelope =
      mediaType === json
        ? yield* Effect.result(
            response.json.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(errorEnvelope)),
            ),
          )
        : undefined;
    if (envelope && Result.isSuccess(envelope)) {
      return yield* new XrpcRemoteError({
        status,
        retryAfter,
        error: envelope.success.error,
        detail: envelope.success.message,
      });
    }
    return yield* new UnexpectedResponse({
      status,
      retryAfter,
      mediaType,
      reason: "error-envelope",
    });
  }
  if (expectedMediaType !== undefined && mediaType !== expectedMediaType) {
    return yield* new UnexpectedResponse({
      status,
      retryAfter,
      mediaType,
      reason: "media-type",
    });
  }
  return response;
});

export function directClient<E, R>(
  http: HttpClient.HttpClient.With<E, R>,
  baseUrl = origin,
) {
  const request = http.pipe(
    HttpClient.mapRequest(HttpClientRequest.prependUrl(baseUrl)),
  );
  const repoResponse = Effect.fnUntraced(function* (
    input: typeof getRepo.query.Type,
  ) {
    const query = yield* Schema.encodeEffect(getRepo.query)(input);
    const response = yield* request.get(xrpcPath(getRepo.nsid), {
      urlParams: query,
    });
    return yield* checkResponse(response, getRepo.mediaType);
  });

  return {
    queryLabels: Effect.fnUntraced(function* (
      input: typeof queryLabels.query.Type,
    ) {
      const query = yield* Schema.encodeEffect(queryLabels.query)({
        ...input,
        limit: input.limit ?? queryLabels.defaultLimit,
      });
      const response = yield* request.get(xrpcPath(queryLabels.nsid), {
        urlParams: query,
      });
      const checked = yield* checkResponse(response, json);
      return yield* checked.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(queryLabels.output)),
      );
    }),
    updateHandle: Effect.fnUntraced(function* (
      input: typeof updateHandle.input.Type,
    ) {
      const post = yield* HttpClientRequest.post(
        xrpcPath(updateHandle.nsid),
      ).pipe(HttpClientRequest.schemaBodyJson(updateHandle.input)(input));
      const response = yield* request.execute(post);
      yield* checkResponse(response);
    }),
    createRecord: Effect.fnUntraced(function* (
      input: typeof createRecord.input.Type,
    ) {
      const post = yield* HttpClientRequest.post(
        xrpcPath(createRecord.nsid),
      ).pipe(HttpClientRequest.schemaBodyJson(createRecord.input)(input));
      const response = yield* checkResponse(yield* request.execute(post), json);
      return yield* response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(createRecord.output)),
      );
    }),
    getRepo: Effect.fnUntraced(function* (input: typeof getRepo.query.Type) {
      const response = yield* repoResponse(input);
      return new Uint8Array(yield* response.arrayBuffer);
    }),
    uploadBlob: Effect.fnUntraced(function* (
      body: Stream.Stream<Uint8Array>,
      contentType: string,
      contentLength?: number,
    ) {
      const response = yield* request.execute(
        HttpClientRequest.post(xrpcPath(uploadBlob.nsid)).pipe(
          HttpClientRequest.bodyStream(body, { contentType, contentLength }),
        ),
      );
      const checked = yield* checkResponse(response, json);
      return yield* checked.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(uploadBlob.output)),
      );
    }),
    getBlob: Effect.fnUntraced(function* (input: typeof getBlob.query.Type) {
      const query = yield* Schema.encodeEffect(getBlob.query)(input);
      const response = yield* request.get(xrpcPath(getBlob.nsid), {
        urlParams: query,
      });
      const checked = yield* checkResponse(response);
      return {
        body: checked.stream,
        contentType: checked.headers["content-type"],
        contentLength: checked.headers["content-length"],
      };
    }),
    getRepoStream: (input: typeof getRepo.query.Type) =>
      repoResponse(input).pipe(Effect.map((response) => response.stream)),
  };
}

const api = HttpApi.make("xrpc-probe").add(
  HttpApiGroup.make("xrpc").add(
    HttpApiEndpoint.get("queryLabels", xrpcPath(queryLabels.nsid), {
      query: queryLabels.query,
      success: queryLabels.output,
    }),
    HttpApiEndpoint.post("updateHandle", xrpcPath(updateHandle.nsid), {
      payload: updateHandle.input,
      success: HttpApiSchema.Empty(200),
    }),
    HttpApiEndpoint.post("createRecord", xrpcPath(createRecord.nsid), {
      payload: createRecord.input,
      success: createRecord.output,
    }),
    HttpApiEndpoint.get("getRepo", xrpcPath(getRepo.nsid), {
      query: getRepo.query,
      success: Schema.Uint8Array.pipe(
        HttpApiSchema.asUint8Array({ contentType: getRepo.mediaType }),
      ),
      error: declaredRepoError.pipe(HttpApiSchema.status(400)),
    }),
    HttpApiEndpoint.post("uploadBlob", xrpcPath(uploadBlob.nsid), {
      headers: {
        "content-type": Schema.optionalKey(Schema.String),
        "content-length": Schema.optionalKey(Schema.String),
      },
      payload: HttpApiSchema.StreamUint8Array({
        contentType: uploadBlob.mediaType,
      }),
      success: uploadBlob.output,
    }),
    HttpApiEndpoint.get("getBlob", xrpcPath(getBlob.nsid), {
      query: getBlob.query,
      success: HttpApiSchema.WithHeaders(
        HttpApiSchema.StreamUint8Array({ contentType: getBlob.mediaType }),
        {
          "content-type": Schema.optionalKey(Schema.String),
          "content-length": Schema.optionalKey(Schema.String),
        },
      ),
    }),
    HttpApiEndpoint.get("getRepoStream", xrpcPath(getRepo.nsid), {
      query: getRepo.query,
      success: HttpApiSchema.StreamUint8Array({
        contentType: getRepo.mediaType,
      }),
      error: declaredRepoError.pipe(HttpApiSchema.status(400)),
    }),
  ),
);

export const generatedClient = Effect.fnUntraced(function* <E, R>(
  httpClient: HttpClient.HttpClient.With<E, R>,
  baseUrl = origin,
) {
  const client = yield* HttpApiClient.makeWith(api, {
    baseUrl,
    httpClient,
  });
  return client.xrpc;
});
