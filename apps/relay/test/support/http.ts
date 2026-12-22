import { Data, Effect, Layer } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";

export class Offline extends Data.TaggedError("Offline") {}

/** Supply the same offline transport to DID resolution and XRPC. */
export const httpLayer = (
  respond: (url: URL) => Effect.Effect<Response, Offline>,
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      respond(url).pipe(
        Effect.map((response) => HttpClientResponse.fromWeb(request, response)),
        Effect.mapError(
          (cause) =>
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request, cause }),
            }),
        ),
      ),
    ),
  );
