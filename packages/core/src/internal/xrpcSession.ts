/**
 * Adapt an authenticated session to the HTTP transport shared by unary calls.
 */
import {
  Array as Arr,
  Data,
  Effect,
  Predicate,
  Record as Rec,
  Stream,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import type {
  Session,
  SessionRouting,
  SessionTransportError,
} from "../XrpcClient.js";

function routingHeaders({ proxy, labelers }: SessionRouting) {
  const headers = new Headers();

  if (proxy) headers.set("atproto-proxy", `${proxy.did}#${proxy.service}`);

  if (labelers) {
    const selections = Arr.groupBy(labelers, (labeler) => labeler.did);

    for (const [did, entries] of Rec.toEntries(selections)) {
      const redact = Arr.some(entries, (entry) => entry.redact === true);

      headers.append("atproto-accept-labelers", redact ? `${did};redact` : did);
    }
  }

  return headers;
}

/** @internal */
export function client<E>(
  session: Session<E>,
  origin: string,
  TransportError: typeof SessionTransportError<E>,
  routing?: SessionRouting,
): HttpClient.HttpClient {
  const reasons = Data.taggedEnum<SessionTransportError<E>["reason"]>();
  const selections = routing && routingHeaders(routing);

  return HttpClient.make((request, url, signal) => {
    const failure = (reason: SessionTransportError<E>["reason"]) =>
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new TransportError({ reason }),
        }),
      });

    return Effect.gen(function* () {
      if (url.origin !== origin) return yield* failure(reasons.Destination());

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? (request.body.text ?? new Uint8Array(request.body.body))
        : undefined;

      if (body === undefined && !Predicate.isTagged(request.body, "Empty"))
        return yield* failure(reasons.RequestBody());

      const headers = new Headers(request.headers);

      headers.delete("content-length");
      selections?.forEach((value, name) => headers.set(name, value));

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
        .pipe(Effect.mapError((cause) => failure(reasons.Send({ cause }))));

      const received = HttpClientResponse.fromWeb(request, response);

      const redirect =
        response.redirected ||
        [301, 302, 303, 307, 308].includes(response.status);

      if (redirect || !response.headers.get("DPoP-Nonce")) {
        // Closing the reader's scope cancels the body without pulling a chunk.
        // Even a failed cancellation must preserve the session failure.
        if (response.body !== null)
          yield* Stream.toPull(received.stream).pipe(
            Effect.scoped,
            Effect.ignoreCause,
          );

        return yield* failure(
          redirect ? reasons.Redirect() : reasons.MissingNonce(),
        );
      }

      return received;
    });
  });
}
