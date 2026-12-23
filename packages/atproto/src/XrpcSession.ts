/**
 * Bind JSON queries and procedures to the personal data server (PDS)
 * of an existing OAuth session. {@link client} takes the verified origin
 * and resource transport from {@link Session}.
 *
 * The transport handles sign-in state, credentials and token refresh.
 * Use {@link XrpcClient} for subscriptions or streaming bodies.
 *
 * ## Quickstart
 *
 * **Example** (List collections on the signed-in account's PDS)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { Repo, XrpcSession, type Syntax } from "effect-atproto";
 *
 * function collections<E>(session: XrpcSession.Session<E>, did: Syntax.Did) {
 *   return Effect.gen(function* () {
 *     const account = yield* XrpcSession.client(session);
 *     const info = yield* account.query(Repo.describeRepo, {
 *       params: { repo: did },
 *     });
 *     return info.collections;
 *   });
 * }
 * ```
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
 * An established OAuth session's PDS origin and request transport.
 * The application supplies both values after sign-in.
 *
 * **Details**
 *
 * `send` receives an absolute URL, method, headers, abort signal and any
 * encoded body. It must honor cancellation and the redirect policy, add
 * DPoP credentials for that request and return the final HTTP response.
 * The transport owns refresh and any replay.
 *
 * **Gotchas**
 *
 * Return HTTP error responses with their headers and body intact so XRPC
 * can decode them. A failure in the Effect error channel becomes a
 * transport error, even if the server returned a declared XRPC error.
 */
export interface Session<E> {
  readonly origin: string;
  readonly send: (url: string, init: RequestInit) => Effect.Effect<Response, E>;
}

/**
 * An authenticated client for queries and procedures with JSON or empty
 * bodies. Each call uses the session's origin. The descriptor determines
 * the parameters, input, result and any schema dependencies.
 *
 * **Example** (Send a preference to a custom endpoint)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Xrpc, XrpcBody, type XrpcSession } from "effect-atproto";
 *
 * const setTheme = Xrpc.procedure("com.example.settings.setTheme", {
 *   input: XrpcBody.json(Schema.Struct({ dark: Schema.Boolean })),
 * });
 *
 * const saveTheme = (account: XrpcSession.Client, dark: boolean) =>
 *   account.procedure(setTheme, { input: { dark } });
 * ```
 */
export interface Client {
  /**
   * Send a GET to the session's PDS. Pass `params` for a query with a
   * parameter schema, or an empty options object for a parameterless query.
   */
  readonly query: <D extends BufferedQuery>(
    endpoint: D,
    options: EndpointOptions<D, never>,
  ) => Effect.Effect<
    ClientOutput<D, XrpcResponseError>,
    XrpcError<ErrorCode<D>>,
    ClientServices<D, never>
  >;

  /**
   * Send a POST to the session's PDS. Pass the decoded value as `input`
   * when the descriptor declares a JSON body. The schema encodes it before
   * the transport receives the request.
   */
  readonly procedure: <D extends BufferedProcedure>(
    endpoint: D,
    options: EndpointOptions<D, never>,
  ) => Effect.Effect<
    ClientOutput<D, XrpcResponseError>,
    XrpcError<ErrorCode<D>>,
    ClientServices<D, never>
  >;
}

/**
 * The session's PDS URL failed the origin check. {@link client} fails
 * with `XrpcSessionOriginError` before calling the transport. Check for
 * a path, credentials, query string or fragment in the configured origin.
 */
export class OriginError extends Data.TaggedError("XrpcSessionOriginError")<{
  readonly message: string;
}> {}

/**
 * A session request failed before XRPC could decode the response.
 * The HTTP transport error inside {@link XrpcTransportError} carries
 * this error as its cause.
 *
 * **Details**
 *
 * `destination` and `request-body` indicate a rejected request.
 * `send` carries the adapter failure in `cause`. A redirected response
 * produces `redirect`. A response without a nonempty `DPoP-Nonce`
 * header produces `missing-nonce`.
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
 * Create a {@link Client} for the verified PDS in a {@link Session}.
 * Supply an HTTPS origin or an HTTP loopback origin. Invalid origins
 * fail with {@link OriginError} before the first request.
 *
 * **Details**
 *
 * The client checks the destination, sets `redirect` to `"error"` and
 * passes the abort signal to `send`. Each dispatched call invokes
 * `send` once. The session provides the transport, so constructing
 * the client needs no HTTP client layer.
 *
 * **Gotchas**
 *
 * The client checks the resource server's `DPoP-Nonce` header even on
 * error responses. A missing nonce leads to {@link TransportError}
 * before the remote error body can be decoded.
 *
 * **Example** (Check a session adapter with a local response)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Xrpc, XrpcBody, XrpcSession } from "effect-atproto";
 *
 * const status = Xrpc.query("com.example.account.status", {
 *   output: XrpcBody.json(Schema.Struct({ ready: Schema.Boolean })),
 * });
 *
 * const ready = Effect.gen(function* () {
 *   const account = yield* XrpcSession.client({
 *     origin: "https://pds.example.com",
 *     send: () => Effect.succeed(Response.json(
 *       { ready: true },
 *       { headers: { "DPoP-Nonce": "test-nonce" } },
 *     )),
 *   });
 *   return (yield* account.query(status, {})).ready;
 * });
 *
 * await Effect.runPromise(ready); // true
 * ```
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
