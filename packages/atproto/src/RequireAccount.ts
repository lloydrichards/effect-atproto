/**
 * Authenticate an XRPC query or procedure before decoding the request.
 * {@link RequireAccount} asks the application's {@link AccountVerifier}
 * to check the credentials and supplies {@link CurrentAccount} to
 * the protected handler.
 *
 * The handler decides whether the account's grants allow the operation.
 * Attach the middleware to the same descriptor you register with the group.
 *
 * ## Quickstart
 *
 * **Example** (Return the signed-in account's DID)
 *
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import {
 *   AccountVerifier, CurrentAccount, RequireAccount, Xrpc,
 *   XrpcBody, XrpcGroup, XrpcServer,
 * } from "effect-atproto";
 *
 * const whoAmI = Xrpc.query("com.example.account.whoAmI", {
 *   output: XrpcBody.json(Schema.Struct({ did: Schema.String })),
 * });
 * const api = XrpcGroup.make("account", whoAmI).middleware(whoAmI, RequireAccount);
 * const handlers = XrpcServer.handlers(api, (routes) =>
 *   routes.handle(whoAmI, () => Effect.map(CurrentAccount, ({ did }) => ({ did }))),
 * );
 *
 * const routes = (verifier: AccountVerifier["Service"]) => {
 *   const auth = RequireAccount.layer.pipe(
 *     Layer.provide(Layer.succeed(AccountVerifier, verifier)),
 *   );
 *   return XrpcServer.layer(api).pipe(Layer.provide([handlers, auth]));
 * };
 * ```
 */

import { Context, Data, Effect, Layer, Predicate } from "effect";
import { HttpServerResponse } from "effect/http";

/**
 * The account identity and OAuth scopes returned by {@link AccountVerifier}.
 * A protected handler reads these values through {@link CurrentAccount}.
 */
export interface VerifiedAccount {
  /**
   * The verified account DID for this request.
   */
  readonly did: string;

  /**
   * The OAuth scopes granted to the caller. The handler checks the grants
   * required for the requested operation.
   */
  readonly scopes: ReadonlyArray<string>;
}

/**
 * The authenticated account for one request. {@link RequireAccount}
 * provides this service during request decoding, handler execution and
 * response encoding.
 *
 * **Example** (Read the account inside a protected handler)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { CurrentAccount } from "effect-atproto";
 *
 * const caller = Effect.gen(function* () {
 *   const { did, scopes } = yield* CurrentAccount;
 *   return { did, grantCount: scopes.length };
 * });
 * ```
 */
export class CurrentAccount extends Context.Service<
  CurrentAccount,
  VerifiedAccount
>()("effect-atproto/CurrentAccount") {}

/**
 * Request metadata passed to {@link AccountVerifier.verify} before XRPC
 * reads the body. The verifier resolves `target` against the deployment's
 * trusted public origin when checking the DPoP proof.
 */
export interface AccountRequest {
  readonly method: string;
  readonly target: string;
  readonly headers: Readonly<Partial<Record<string, string>>>;
}

/**
 * A successful verification result. The middleware provides `account` as
 * {@link CurrentAccount} and sends `nonce` in the response's `DPoP-Nonce`
 * header.
 */
export interface VerifiedAccountRequest {
  readonly account: VerifiedAccount;
  readonly nonce: string;
}

/**
 * A credential challenge that ends the request with HTTP 401.
 * The middleware sends the verifier's nonce and a `WWW-Authenticate`
 * challenge. The handler does not run.
 *
 * **Details**
 *
 * `MissingCredentials` produces `AuthenticationRequired`, `InvalidToken`
 * produces `invalid_token` and `NonceRequired` produces `use_dpop_nonce`.
 *
 * **Example** (Request a new proof with a server-issued nonce)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { AccountChallenge } from "effect-atproto";
 *
 * const requireNonce = (nonce: string) =>
 *   Effect.fail(new AccountChallenge({ reason: "NonceRequired", nonce }));
 * ```
 */
export class AccountChallenge extends Data.TaggedError("XrpcAccountChallenge")<{
  readonly reason: "MissingCredentials" | "InvalidToken" | "NonceRequired";
  readonly nonce: string;
}> {}

/**
 * The verifier could not establish an authentication result. The middleware
 * returns HTTP 500 with `InternalServerError` and includes the nonce if
 * available. The optional `cause` stays on the server.
 */
export class AccountVerifierUnavailable extends Data.TaggedError(
  "XrpcAccountVerifierUnavailable",
)<{
  readonly nonce?: string;
  readonly cause?: unknown;
}> {}

/**
 * The application's service for verifying DPoP credentials against the
 * configured server audience and origin. {@link RequireAccount.layer}
 * uses this service for every protected request.
 */
export class AccountVerifier extends Context.Service<
  AccountVerifier,
  {
    /**
     * Check the request metadata and return the verified account and a
     * resource-server nonce. Fail with {@link AccountChallenge} for a
     * credential rejection or {@link AccountVerifierUnavailable} when
     * verification cannot complete.
     */
    readonly verify: (
      request: AccountRequest,
    ) => Effect.Effect<
      VerifiedAccountRequest,
      AccountChallenge | AccountVerifierUnavailable
    >;
  }
>()("effect-atproto/AccountVerifier") {}

const authHeaders = (nonce?: string) =>
  nonce === undefined
    ? { "cache-control": "no-store" }
    : { "cache-control": "no-store", "dpop-nonce": nonce };

const unavailable = (nonce?: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: "InternalServerError" },
    { status: 500, headers: authHeaders(nonce) },
  );

const challengeCodes = {
  NonceRequired: "use_dpop_nonce",
  InvalidToken: "invalid_token",
  MissingCredentials: "AuthenticationRequired",
} as const;

function renderChallenge(challenge: AccountChallenge) {
  const code = challengeCodes[challenge.reason];

  const authenticate =
    code === "AuthenticationRequired" ? "DPoP" : `DPoP error="${code}"`;

  return HttpServerResponse.jsonUnsafe(
    { error: code },
    {
      status: 401,
      headers: {
        ...authHeaders(challenge.nonce),
        "www-authenticate": authenticate,
      },
    },
  );
}

/**
 * Account middleware for individual XRPC queries and procedures.
 * Attach it with `group.middleware(endpoint, RequireAccount)`. Register
 * the handlers and routes against the returned group.
 *
 * **Gotchas**
 *
 * The group checks descriptor identity. Recreating an endpoint with
 * the same NSID fails registration. Keep the descriptor passed to
 * {@link XrpcGroup.make} and reuse it for the middleware and handler.
 */
export class RequireAccount extends Context.Service<
  RequireAccount,
  {
    /**
     * Run the verifier before the protected route. On success, run `next`
     * with {@link CurrentAccount} and set the response nonce and
     * `Cache-Control: no-store`. Verification failures skip `next` and
     * produce a challenge or a server error.
     */
    readonly protect: <R>(
      request: AccountRequest,
      next: Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
    ) => Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      never,
      Exclude<R, CurrentAccount>
    >;
  }
>()("effect-atproto/RequireAccount") {
  private static readonly make = Effect.gen(function* () {
    const verifier = yield* AccountVerifier;

    return RequireAccount.of({
      protect: Effect.fn("RequireAccount.protect")(
        <R>(
          request: AccountRequest,
          next: Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
        ) =>
          Effect.suspend(() => verifier.verify(request)).pipe(
            Effect.matchEffect({
              onFailure: (failure) =>
                Effect.succeed(
                  Predicate.isTagged(failure, "XrpcAccountChallenge")
                    ? renderChallenge(failure)
                    : unavailable(failure.nonce),
                ),
              onSuccess: ({ account, nonce }) =>
                next.pipe(
                  Effect.provideService(CurrentAccount, account),
                  Effect.map(HttpServerResponse.setHeaders(authHeaders(nonce))),
                  Effect.catchDefect(() => Effect.succeed(unavailable(nonce))),
                ),
            }),
            Effect.catchDefect(() => Effect.succeed(unavailable())),
          ),
      ),
    });
  });

  /**
   * Build the middleware with an application-supplied {@link AccountVerifier}.
   * Provide it alongside the handlers to {@link XrpcServer.layer}.
   *
   * **Example** (Connect a verification function to the middleware)
   *
   * ```ts
   * import { Layer } from "effect";
   * import { AccountVerifier, RequireAccount } from "effect-atproto";
   *
   * const middleware = (verify: AccountVerifier["Service"]["verify"]) =>
   *   RequireAccount.layer.pipe(
   *     Layer.provide(Layer.succeed(AccountVerifier, { verify })),
   *   );
   * ```
   */
  static readonly layer = Layer.effect(this, this.make);
}
