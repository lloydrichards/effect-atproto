/**
 * Sign in and restore an account with {@link Sessions}. Provide one Layer
 * per application registration. The adapter owns credentials and refresh.
 *
 * ## Quickstart
 *
 * **Example** (Restore a selected authorization before posting)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { Sessions, type SessionId } from "effect-atproto/oauth";
 * import { Post } from "effect-atproto/bsky";
 *
 * const publish = (id: SessionId, text: string) =>
 *   Sessions.use((sessions) => sessions.restore(id)).pipe(
 *     Effect.flatMap((account) => Post.createWithSession(account, { text })),
 *   );
 * ```
 */

import {
  Array as Arr,
  Context,
  Data,
  Effect,
  Layer,
  type Redacted,
  Schema,
  String as Text,
} from "effect";
import { oauth } from "./internal/sdk.js";
import { Syntax, XrpcClient } from "#core";

/** Decode a stored authorization reference. Check ownership in the application before using it. */
export const SessionId = Schema.NonEmptyString.pipe(
  Schema.brand("OAuthSessionId"),
);

/** An opaque identifier decoded by {@link SessionId}. A DID can have multiple grants. */
export type SessionId = typeof SessionId.Type;

/** The store could not establish the durable outcome of an operation. */
export class StoreError extends Data.TaggedError("OAuthStoreError") {}

/** Sign-in failed before a verified account could be returned. */
export class LoginError extends Data.TaggedError("OAuthLoginError")<{
  readonly reason:
    | "discovery"
    | "denied"
    | "callback"
    | "exchange"
    | "identity"
    | "scope";
}> {}

/** The grant cannot currently serve a request. Start a new login for `reauthorize`. */
export class RestoreError extends Data.TaggedError("OAuthRestoreError")<{
  readonly cause?: XrpcClient.SessionOriginError;
  readonly reason:
    | "closed"
    | "refresh-in-progress"
    | "reauthorize"
    | "unavailable";
}> {}

/** The initiating context and an app-defined lookup key for the return destination. */
export interface LoginOptions {
  readonly account: Syntax.AtIdentifier;
  readonly scopes: ReadonlyArray<string>;
  readonly binding: Redacted.Redacted;
  readonly continuation: string;
}

/** The saved authorization and the continuation from the claimed attempt. */
export interface LoginReceipt {
  readonly sessionId: SessionId;
  readonly did: Syntax.Did;
  readonly continuation: string;
}

/** Local closure succeeded. Only `acknowledged` confirms an issuer response for the submitted token. */
export type SignOutResult =
  | "acknowledged"
  | "unsupported"
  | "unconfirmed"
  | "already-closed";

/**
 * Manage grants across requests. Use `Sessions.layer` to acquire the platform adapter.
 * Keep the selected session ID in the application's authenticated context.
 */
export class Sessions extends Context.Service<
  Sessions,
  {
    /** Start a bound attempt and return the URL for the application to open. */
    readonly beginLogin: (
      options: LoginOptions,
    ) => Effect.Effect<URL, LoginError | StoreError>;
    /** Pass the original callback parameters, preserving duplicates. */
    readonly completeLogin: (
      params: URLSearchParams,
      options: Pick<LoginOptions, "binding">,
    ) => Effect.Effect<LoginReceipt, LoginError | StoreError>;
    /** Return a bound account. Later sends can fail with the same recovery reasons. */
    readonly restore: (
      id: SessionId,
    ) => Effect.Effect<
      Account<RestoreError | StoreError>,
      RestoreError | StoreError
    >;
    /** Close the local grant first, then report remote cleanup as data. */
    readonly signOut: (
      id: SessionId,
    ) => Effect.Effect<SignOutResult, StoreError>;
  }
>()("effect-atproto/oauth/Sessions") {
  /** Acquire the adapter and bind its signed transports to verified PDS origins. */
  static readonly make = <E, R>(
    acquire: Effect.Effect<Adapter, E, R>,
  ): Effect.Effect<Sessions["Service"], E, R> =>
    Effect.map(acquire, (adapter) => bind(adapter));

  /** Share an adapter and release its resources when the Layer closes. */
  static readonly layer = <E, R>(acquire: Effect.Effect<Adapter, E, R>) =>
    Layer.effect(this, this.make(acquire));
}

/**
 * Supply the platform's login flow and signed transport. Bind the state to
 * the initiating context, verify issuer and subject, claim each callback once
 * and keep refresh and sign-out under the same store owner. A restored
 * transport must check for local closure before every authenticated dispatch.
 */
export interface Adapter {
  /** Discover the verified account and save a bound, expiring authorization attempt. */
  readonly beginLogin: Sessions["Service"]["beginLogin"];
  /** Claim the attempt and return a receipt after the grant is durably saved. */
  readonly completeLogin: Sessions["Service"]["completeLogin"];
  /** Supply a signed transport and the actual granted scope for this authorization. */
  readonly restore: (id: SessionId) => Effect.Effect<
    XrpcClient.Session<RestoreError | StoreError> & {
      readonly did: Syntax.Did;
      readonly scope: string;
    },
    RestoreError | StoreError
  >;
  /** Prevent dispatch and replay before attempting issuer cleanup. */
  readonly signOut: Sessions["Service"]["signOut"];
}

const hasScope = (scope: string) =>
  Arr.contains(Text.split(scope, " "), "atproto");

/**
 * Check the subject, token type and baseline permission on the raw token
 * response before an SDK can replace the subject with the stored DID.
 * The provider must still validate the full grant and issuer.
 */
export const matchesGrant = (did: Syntax.Did) =>
  Schema.is(
    Schema.Struct({
      sub: Schema.Literal(did),
      scope: Schema.String.check(Schema.makeFilter(hasScope)),
      token_type: Schema.Literal("DPoP"),
    }),
  );

const bind = (adapter: Adapter): Sessions["Service"] => ({
  beginLogin: Effect.fn("Sessions.beginLogin")(function* (options) {
    if (
      !Arr.contains(options.scopes, "atproto") ||
      Arr.some(
        options.scopes,
        (scope) => !/^[\x21\x23-\x5b\x5d-\x7e]+$/u.test(scope),
      )
    )
      return yield* new LoginError({ reason: "scope" });

    return yield* adapter.beginLogin(options);
  }),
  completeLogin: Effect.fn("Sessions.completeLogin")(
    function* (params, options) {
      const response = params.has("error") ? "error" : "code";

      if (
        (params.has("code") && params.has("error")) ||
        Arr.some(
          ["state", "iss", response],
          (key) => params.getAll(key).length !== 1 || !params.get(key),
        )
      )
        return yield* new LoginError({ reason: "callback" });

      return yield* adapter.completeLogin(new URLSearchParams(params), options);
    },
  ),
  restore: Effect.fn("Sessions.restore")(function* (id) {
    const transport = yield* adapter.restore(id);

    if (!Schema.is(Syntax.Did)(transport.did) || !hasScope(transport.scope))
      return yield* new RestoreError({ reason: "reauthorize" });

    const client = yield* XrpcClient.fromSession(transport).pipe(
      Effect.mapError(
        (cause) => new RestoreError({ reason: "reauthorize", cause }),
      ),
    );

    return {
      client,
      did: transport.did,
      origin: transport.origin,
      scope: transport.scope,
    };
  }),
  signOut: adapter.signOut,
});

/**
 * The part of an established `@atproto/oauth-client` session used by
 * {@link fromSession}. The OAuth client owns discovery, storage,
 * refresh, DPoP proofs and sign-out.
 */
export interface Session {
  /** The account selected at login. */
  readonly did: string;
  /** Read the verified PDS audience, account DID and granted scopes. */
  getTokenInfo(): PromiseLike<{
    readonly aud: string;
    readonly sub: string;
    readonly scope: string;
  }>;
  /** Send the absolute PDS URL with the supplied signal and redirect policy. */
  fetchHandler(url: string, init: RequestInit): PromiseLike<Response>;
}

/**
 * The OAuth client could not supply token information, the account
 * changed, or the grant lacks the `atproto` scope. Restore the account
 * or sign in again. A later request can fail with
 * {@link SendError} in the session transport error.
 */
export class SessionError extends Data.TaggedError("OAuthSessionError")<{
  readonly reason: "token-info" | "account" | "scope";
}> {}

/**
 * The OAuth adapter failed to send a request. The session reports this
 * as the cause of the `Send` reason without exposing the provider response.
 */
export class SendError extends Data.TaggedError("OAuthSendError") {}

/**
 * A bound account. The default send error comes from {@link fromSession}.
 * Managed sessions preserve the adapter failure in E. The DID and origin identify
 * the account and PDS. Check the granted scope string before offering writes.
 */
export interface Account<E = SendError> {
  readonly client: XrpcClient.SessionClient<E>;
  readonly did: Syntax.Did;
  readonly origin: string;
  readonly scope: string;
}

/**
 * Bind an official OAuth session to its verified PDS. Returns the
 * {@link XrpcClient.SessionClient}, account DID, PDS origin and granted scope string.
 * Check the grant before offering an operation that needs permission.
 *
 * **Details**
 *
 * Binding reads token metadata once and fails with {@link SessionError}
 * or {@link XrpcClient.SessionOriginError}. The client passes absolute URLs to the
 * session so a refresh cannot retarget a write. Bind again after a new grant.
 * For a custom Effect transport, use {@link XrpcClient.fromSession}.
 *
 * **Example** (Check the signed-in account at the PDS)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Syntax, Xrpc } from "effect-atproto";
 * import * as OAuth from "effect-atproto/oauth";
 *
 * const getSession = Xrpc.query("com.atproto.server.getSession", {
 *   output: Xrpc.json(Schema.Struct({ did: Syntax.Did })),
 * });
 *
 * const currentAccount = (session: OAuth.Session) =>
 *   Effect.gen(function* () {
 *     const { client } = yield* OAuth.fromSession(session);
 *     return yield* client.query(getSession, {});
 *   });
 * ```
 */
export const fromSession = Effect.fn("OAuth.fromSession")(function* (
  session: Session,
): Effect.fn.Return<Account, SessionError | XrpcClient.SessionOriginError> {
  const { aud, sub, scope } = yield* oauth({
    try: () => session.getTokenInfo(),
    catch: () => new SessionError({ reason: "token-info" }),
  });

  if (sub !== session.did || !Schema.is(Syntax.Did)(sub))
    return yield* new SessionError({ reason: "account" });

  if (!hasScope(scope)) return yield* new SessionError({ reason: "scope" });

  const client = yield* XrpcClient.fromSession({
    origin: aud,
    send: (url, init) =>
      oauth({
        try: () => session.fetchHandler(url, init),
        catch: () => new SendError(),
      }),
  });

  return { client, did: sub, origin: aud, scope };
});
