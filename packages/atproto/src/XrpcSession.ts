/**
 * Adapt an authenticated session to the HTTP transport shared by unary calls.
 */
import { Data, Effect, Predicate } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import type { Session } from "./XrpcClient.js";

/**
 * A session request failed before XRPC could decode the response. Catch
 * `XrpcSessionTransportError` on the session query or procedure and
 * inspect `reason` to decide how to recover.
 *
 * **Details**
 *
 * `destination` and `request-body` indicate a rejected request.
 * `send` carries the adapter failure in `cause`. A redirected response
 * produces `redirect`. A response without a nonempty `DPoP-Nonce`
 * header produces `missing-nonce`.
 */
export class SessionTransportError extends Data.TaggedError(
  "XrpcSessionTransportError",
)<{
  readonly reason:
    | "destination"
    | "request-body"
    | "send"
    | "redirect"
    | "missing-nonce";
  readonly cause?: unknown;
}> {}

/** @internal */
export function client<E>(
  session: Session<E>,
  origin: string,
): HttpClient.HttpClient {
  const http = HttpClient.make((request, url, signal) => {
    const failure = (
      reason: SessionTransportError["reason"],
      cause?: unknown,
    ) =>
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new SessionTransportError({ reason, cause }),
        }),
      });

    return Effect.gen(function* () {
      if (url.origin !== origin) return yield* failure("destination");

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? request.body.text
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

      if (response.redirected || !response.headers.get("DPoP-Nonce")) {
        const responseBody = response.body;

        if (responseBody !== null)
          yield* Effect.tryPromise({
            try: () => responseBody.cancel(),
            catch: (cause) => failure("send", cause),
          }).pipe(Effect.ignore);

        return yield* failure(
          response.redirected ? "redirect" : "missing-nonce",
        );
      }

      return HttpClientResponse.fromWeb(request, response);
    });
  });

  return http;
}
