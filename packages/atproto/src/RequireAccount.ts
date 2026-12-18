/**
 * Verifies account credentials before protected XRPC requests are decoded.
 * Attach {@link RequireAccount} to an endpoint and yield {@link CurrentAccount}
 * from its handler. Provide the deployment's {@link AccountVerifier} to the middleware Layer.
 */
import { Context, Data, Effect, Layer, Predicate } from "effect";
import { HttpServerResponse } from "effect/http";

/**
 * The verified account DID and granted OAuth scopes available to the handler.
 * The handler uses these grants to authorize the operation it is about to perform.
 */
export interface VerifiedAccount {
  readonly did: string;
  readonly scopes: ReadonlyArray<string>;
}

/**
 * The authenticated account of the current request. A protected route provides
 * this service for request decoding, the handler, and response encoding.
 */
export class CurrentAccount extends Context.Service<
  CurrentAccount,
  VerifiedAccount
>()("effect-atproto/CurrentAccount") {}

/**
 * Request metadata available to a verifier before XRPC reads the body.
 * Resolve the request target against the deployment's trusted public origin
 * when verifying a DPoP proof.
 */
export interface AccountRequest {
  readonly method: string;
  readonly target: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
}

/**
 * A verified account and the resource-server nonce to send with its response.
 */
export interface VerifiedAccountRequest {
  readonly account: VerifiedAccount;
  readonly nonce: string;
}

/**
 * An expected authentication rejection. The middleware uses the reason to
 * render the HTTP challenge and sends the verifier's resource-server nonce.
 */
export class AccountChallenge extends Data.TaggedError("XrpcAccountChallenge")<{
  readonly reason: "MissingCredentials" | "InvalidToken" | "NonceRequired";
  readonly nonce: string;
}> {}

/**
 * The verifier could not establish an authentication result. The middleware
 * returns a generic server error and sends a nonce when one is available.
 */
export class AccountVerifierUnavailable extends Data.TaggedError(
  "XrpcAccountVerifierUnavailable",
)<{
  readonly nonce?: string;
  readonly cause?: unknown;
}> {}

/**
 * Deployment-supplied verifier for DPoP credentials. Verify the request for
 * the configured server audience and origin before returning an account.
 */
export class AccountVerifier extends Context.Service<
  AccountVerifier,
  {
    /**
     * Verify credentials, or fail with a challenge for this request.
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
 * Built-in middleware for unary XRPC endpoints that require an account.
 * Attach it with `group.middleware(endpoint, RequireAccount)`.
 */
export class RequireAccount extends Context.Service<
  RequireAccount,
  {
    /**
     * Authenticate and supply the request account to the route's suspended effect.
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
  /**
   * Provide the built-in middleware using the application's verifier.
   */
  static readonly layer = Layer.effect(
    RequireAccount,
    Effect.gen(function* () {
      const verifier = yield* AccountVerifier;

      return RequireAccount.of({
        protect: Effect.fn("RequireAccount.protect")(
          <R>(
            request: AccountRequest,
            next: Effect.Effect<
              HttpServerResponse.HttpServerResponse,
              never,
              R
            >,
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
                    Effect.map(
                      HttpServerResponse.setHeaders(authHeaders(nonce)),
                    ),
                    Effect.catchDefect(() =>
                      Effect.succeed(unavailable(nonce)),
                    ),
                  ),
              }),
              Effect.catchDefect(() => Effect.succeed(unavailable())),
            ),
        ),
      });
    }),
  );
}
