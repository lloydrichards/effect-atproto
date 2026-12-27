/**
 * Adapt an authenticated session to the HTTP transport shared by unary calls.
 */
import { Effect, Predicate, Stream } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import type { Session, SessionTransportError } from "../XrpcClient.js";

/** @internal */
export function client<E>(
  session: Session<E>,
  origin: string,
  TransportError: typeof SessionTransportError,
): HttpClient.HttpClient {
  return HttpClient.make((request, url, signal) => {
    const failure = (
      reason: SessionTransportError["reason"],
      cause?: unknown,
    ) =>
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new TransportError({ reason, cause }),
        }),
      });

    return Effect.gen(function* () {
      if (url.origin !== origin) return yield* failure("destination");

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? (request.body.text ?? new Uint8Array(request.body.body))
        : undefined;

      if (body === undefined && !Predicate.isTagged(request.body, "Empty"))
        return yield* failure("request-body");

      const headers = new Headers(request.headers);

      headers.delete("content-length");

      const init: RequestInit = {
        method: request.method,
        headers,
        credentials: "omit",
        redirect: "error",
        signal,
      };

      if (body !== undefined) init.body = body;

      const response = yield* session
        .send(url.href, init)
        .pipe(Effect.mapError((cause) => failure("send", cause)));

      const received = HttpClientResponse.fromWeb(request, response);

      if (response.redirected || !response.headers.get("DPoP-Nonce")) {
        // Closing the reader's scope cancels the body without pulling a chunk.
        // Even a failed cancellation must preserve the session failure.
        if (response.body !== null)
          yield* Stream.toPull(received.stream).pipe(
            Effect.scoped,
            Effect.ignoreCause,
          );

        return yield* failure(
          response.redirected ? "redirect" : "missing-nonce",
        );
      }

      return received;
    });
  });
}
