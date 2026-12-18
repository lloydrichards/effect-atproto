/**
 * Bind authenticated JSON XRPC calls to an account's verified PDS. Supply an
 * AT Protocol OAuth resource transport to {@link client}.
 */
import { Data, Effect, Predicate, type Schema } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import type * as Xrpc from "./Xrpc.js";
import type * as XrpcBody from "./XrpcBody.js";
import {
  xrpcUnaryOperations,
  type XrpcError,
  type XrpcResponseError,
} from "./XrpcClient.js";
import type {
  ClientOutput,
  ClientServices,
  EndpointOptions,
  ErrorCode,
} from "./XrpcTypes.js";

type BufferedQuery = Xrpc.Query<
  string,
  Xrpc.QueryOptions & { readonly output?: XrpcBody.Json<Schema.Top> }
>;

type BufferedProcedure = Xrpc.Procedure<
  string,
  Xrpc.ProcedureOptions & {
    readonly input?: XrpcBody.Json<Schema.Top>;
    readonly output?: XrpcBody.Json<Schema.Top>;
  }
>;

/**
 * The resource transport of an established OAuth session. `origin` is the PDS
 * origin verified by OAuth. `send` must honor the abort signal and redirect
 * policy, add DPoP credentials for the absolute URL, and return HTTP error
 * responses so XRPC can decode them. The transport owns refresh and replay.
 */
export interface Session<E> {
  readonly origin: string;
  readonly send: (url: string, init: RequestInit) => Effect.Effect<Response, E>;
}

/**
 * A client for authenticated queries and procedures with JSON or empty bodies.
 * Calls take the endpoint's typed parameters and input. The session supplies
 * the destination.
 */
export interface Client {
  /**
   * Send a GET to the session's PDS and decode the endpoint result.
   */
  readonly query: <D extends BufferedQuery>(
    endpoint: D,
    options: EndpointOptions<NoInfer<D>, never>,
  ) => Effect.Effect<
    ClientOutput<D, XrpcResponseError>,
    XrpcError<ErrorCode<D>>,
    ClientServices<D, never>
  >;

  /**
   * Send a POST to the session's PDS with the endpoint's encoded JSON input.
   */
  readonly procedure: <D extends BufferedProcedure>(
    endpoint: D,
    options: EndpointOptions<NoInfer<D>, never>,
  ) => Effect.Effect<
    ClientOutput<D, XrpcResponseError>,
    XrpcError<ErrorCode<D>>,
    ClientServices<D, never>
  >;
}

/**
 * The session PDS URL must be an HTTPS origin or an HTTP loopback origin.
 */
export class OriginError extends Data.TaggedError("XrpcSessionOriginError")<{
  readonly message: string;
}> {}

/**
 * A session transport failure reported as the HTTP transport cause of an
 * XRPC request. `reason` distinguishes a blocked target, unsupported body,
 * adapter failure, redirect, or missing resource-server nonce.
 */
export class TransportError extends Data.TaggedError(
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

/**
 * Create an XRPC client bound to the verified PDS in `session`. The client
 * checks the final request URL, disables redirects and requires a DPoP nonce
 * on the transport's response before XRPC decoding. Each call invokes the
 * supplied transport once.
 */
export const client = <E>(
  session: Session<E>,
): Effect.Effect<Client, OriginError> =>
  Effect.gen(function* () {
    const pds = URL.parse(session.origin);

    if (
      pds === null ||
      pds.href !== `${pds.origin}/` ||
      (pds.protocol !== "https:" &&
        !(pds.protocol === "http:" && isLoopback(pds.hostname)))
    )
      return yield* new OriginError({
        message: "Expected an HTTPS PDS origin or an HTTP loopback origin.",
      });

    const { origin } = pds;

    const http = HttpClient.make((request, url, signal) => {
      const failure = (reason: TransportError["reason"], cause?: unknown) =>
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            request,
            cause: new TransportError({ reason, cause }),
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

    const xrpc = xrpcUnaryOperations(http);

    return {
      query: (endpoint, options) =>
        xrpc.query(endpoint, { ...options, origin }),
      procedure: (endpoint, options) =>
        xrpc.procedure(endpoint, { ...options, origin }),
    } satisfies Client;
  });

const isLoopback = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "[::1]" ||
  /^127(?:\.[0-9]{1,3}){3}$/u.test(hostname);
