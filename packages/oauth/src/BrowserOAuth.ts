/**
 * Provide OAuth sessions with {@link layer}. Use {@link BrowserSession} to read
 * the current tab's binding, callback and selected session ID.
 *
 * ## Quickstart
 *
 * **Example** (Check the selected account at the PDS)
 *
 * ```ts
 * import { Effect, Option, Schema } from "effect";
 * import { Syntax, Xrpc } from "effect-atproto";
 * import { Sessions } from "effect-atproto/oauth";
 * import { BrowserSession, layer, type Options } from "effect-atproto/oauth/browser";
 *
 * const getSession = Xrpc.query("com.atproto.server.getSession", {
 *   output: Xrpc.json(Schema.Struct({ did: Syntax.Did })),
 * });
 *
 * const currentAccount = (options: Options) => Effect.gen(function* () {
 *   const browser = yield* BrowserSession;
 *   const sessions = yield* Sessions;
 *   const id = yield* browser.selected;
 *   if (Option.isNone(id)) return undefined;
 *   const account = yield* sessions.restore(id.value);
 *   return yield* account.client.query(getSession, {});
 * }).pipe(Effect.provide(layer(options)));
 * ```
 */

import {
  asAtprotoDid,
  BrowserOAuthClient,
  type BrowserOAuthClientOptions,
  type Fetch,
  isExpectedSessionError,
  OAuthSession,
} from "@atproto/oauth-client-browser";
import { invalidToken, oauth, resourcePath } from "./internal/sdk.js";
import { Syntax } from "#core";
import * as OAuth from "./OAuth.js";
import {
  Array as Arr,
  Clock,
  Duration,
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  String as Text,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

const Grant = Schema.Struct({
  sessionId: OAuth.SessionId,
  client: Schema.NonEmptyString,
  did: Syntax.Did,
  issuer: Schema.String,
  endpoint: Schema.String,
  audience: Schema.String,
});

const Attempt = Schema.Struct({
  ...Grant.fields,
  redirect: Schema.NonEmptyString,
  expires: Schema.Finite,
  continuation: Schema.String,
});

// The SDK replaces credentials by DID before the selection write can commit.
const grantJson = Schema.fromJsonString(
  Schema.Struct({ ...Grant.fields, proof: Schema.NonEmptyString }),
);

const attemptJson = Schema.fromJsonString(Attempt);
const decodeGrant = Schema.decodeUnknownOption(grantJson);
const decodeAttempt = Schema.decodeUnknownOption(attemptJson);
const nonce = () => Base64Url.encode(SecureRandom.randomBytesUnsafe(24));

// Browser storage can throw even when the API exists, for example with
// persistence disabled. Keep host exceptions out of the application model.
const storage = <A>(run: () => A) =>
  Effect.sync(run).pipe(
    Effect.catchDefect(() => Effect.fail(new OAuth.StoreError())),
  );

/**
 * Use the current window and one client registration per origin. The
 * namespace separates selection and tab keys. The SDK stores credentials
 * by DID in the origin's shared IndexedDB.
 */
export interface Options {
  readonly host: NonNullable<Document["defaultView"]>;
  readonly clientMetadata: NonNullable<
    BrowserOAuthClientOptions["clientMetadata"]
  >;
  readonly handleResolver: NonNullable<
    BrowserOAuthClientOptions["handleResolver"]
  >;
  readonly namespace: string;
  /** Request explicit consent for a permission upgrade. */
  readonly promptConsent?: (input: OAuth.LoginOptions) => boolean;
}

/**
 * Browser state shared with the sessions Layer. Keep the tab binding secret
 * and pass it to both login operations.
 */
export class BrowserSession extends Context.Service<
  BrowserSession,
  {
    /** A random value persisted across redirects in this tab. */
    readonly binding: Redacted.Redacted;
    /** Fragment parameters at acquisition, before the app clears its history. */
    readonly callback: Option.Option<URLSearchParams>;
    /** Read the selected grant, if this page still owns it. */
    readonly selected: Effect.Effect<
      Option.Option<OAuth.SessionId>,
      OAuth.StoreError
    >;
  }
>()("effect-atproto/oauth/browser/BrowserSession") {}

// The SDK persists PKCE and the proof key in IndexedDB. Check the initiating
// tab and attempt before allowing its callback to consume either.
class Client extends BrowserOAuthClient {
  // Keep the SDK's key, nonce cache and refresh owner. Only the resource
  // transport is specific to the grant that initiated the request.
  restoreBound(did: string, safeFetch: Fetch) {
    return this.restore(did).then(
      ({ server, sub }) =>
        new OAuthSession(server, sub, this.sessionGetter, { safeFetch }),
    );
  }

  proof(did: string) {
    return this.sessionGetter
      .getStored(asAtprotoDid(did))
      .then((stored) => stored?.dpopKey.deriveJwkThumbprint());
  }

  attempt(state: string) {
    return this.stateStore.get(state);
  }
}

const browser = Effect.fnUntraced(function* (options: Options) {
  const { host, namespace, clientMetadata, handleResolver } = options;

  const {
    client_id: registration,
    redirect_uris: [redirectUri],
  } = clientMetadata;

  if (!registration) return yield* new OAuth.StoreError();
  const selectedKey = namespace + ".selected";
  const bindingKey = namespace + ".binding";

  const { localStorage, sessionStorage } = yield* storage(() => ({
    localStorage: host.localStorage,
    sessionStorage: host.sessionStorage,
  }));

  const selected = () =>
    Option.getOrUndefined(
      Option.filter(
        decodeGrant(localStorage.getItem(selectedKey)),
        (grant) => grant.client === registration,
      ),
    );

  const binding = yield* storage(() => {
    const value = sessionStorage.getItem(bindingKey) ?? nonce();
    sessionStorage.setItem(bindingKey, value);

    return Redacted.make(value);
  });

  const attemptKey = namespace + ".login." + Redacted.value(binding);

  let active = yield* storage(selected);
  let exchanging = Option.none<typeof Grant.Type>();

  const isActive = (id: OAuth.SessionId) => active?.sessionId === id;

  const invalidate = (id: OAuth.SessionId) => {
    if (isActive(id)) active = undefined;

    if (selected()?.sessionId === id) localStorage.removeItem(selectedKey);
  };

  const safeFetch = (
    input: RequestInfo | URL,
    init?: RequestInit,
    bound?: typeof Grant.Type,
  ) => {
    const request = new Request(input, { ...init, redirect: "error" });

    if (!bound && request.headers.has("authorization"))
      return host.Promise.resolve(Response.error());

    const grant = Option.getOrUndefined(exchanging) ?? active;

    const form =
      !bound &&
      request.method === "POST" &&
      Text.startsWith(
        request.headers.get("Content-Type") ?? "",
        "application/x-www-form-urlencoded",
      );

    const dispatch = (token: boolean) => {
      if (bound) {
        if (
          !isActive(bound.sessionId) ||
          selected()?.sessionId !== bound.sessionId ||
          !request.headers.get("authorization") ||
          !request.headers.get("dpop")
        )
          return host.Promise.resolve(Response.error());

        if (new URL(request.url).origin !== new URL(bound.audience).origin) {
          invalidate(bound.sessionId);

          return host.Promise.resolve(Response.error());
        }
      } else if (token) {
        if (!grant || grant.endpoint !== request.url)
          return host.Promise.resolve(Response.error());

        if (
          Option.isNone(exchanging) &&
          (!isActive(grant.sessionId) ||
            selected()?.sessionId !== grant.sessionId)
        )
          return host.Promise.resolve(Response.error());
      }

      return host.fetch(request).then((response) => {
        if (
          request.headers.has("dpop") &&
          !response.headers.get("DPoP-Nonce")
        ) {
          void response.body?.cancel();

          return Response.error();
        }

        if (!token || !grant || !response.ok) return response;

        return response
          .clone()
          .json()
          .catch(() => null)
          .then((raw) => {
            if (OAuth.matchesGrant(grant.did)(raw)) return response;

            invalidate(grant.sessionId);
            void response.body?.cancel();

            return Response.error();
          });
      });
    };

    return form
      ? request
          .clone()
          .text()
          .then((body) => dispatch(new URLSearchParams(body).has("grant_type")))
      : dispatch(false);
  };

  const client = yield* Effect.acquireRelease(
    storage(
      () =>
        new Client({
          handleResolver,
          clientMetadata,
          safeFetch,
        }),
    ),
    (owner) =>
      oauth({
        try: () => owner.dispose(),
        catch: () => new OAuth.StoreError(),
      }).pipe(Effect.orDie),
  );

  const page = BrowserSession.of({
    binding,
    callback: Option.fromNullishOr(client.readCallbackParams()),
    selected: storage(() =>
      Option.filter(
        Option.fromNullishOr(active?.sessionId),
        (id) => selected()?.sessionId === id,
      ),
    ),
  });

  const adapter = {
    beginLogin: Effect.fnUntraced(function* (input) {
      if (Redacted.value(input.binding) !== Redacted.value(binding))
        return yield* new OAuth.LoginError({ reason: "callback" });

      const { identityInfo, metadata, pds } = yield* oauth({
        try: (signal) =>
          client.oauthResolver.resolveFromIdentity(input.account, { signal }),
        catch: () => new OAuth.LoginError({ reason: "discovery" }),
      });

      if (
        !metadata.pushed_authorization_request_endpoint ||
        !Schema.is(Syntax.Did)(identityInfo.did)
      )
        return yield* new OAuth.LoginError({ reason: "identity" });
      const sessionId = OAuth.SessionId.make(nonce());

      const url = yield* oauth({
        try: (signal) =>
          client.authorize(identityInfo.did, {
            state: sessionId,
            scope: Arr.join(input.scopes, " "),
            signal,
            prompt: options.promptConsent?.(input) ? "consent" : undefined,
          }),
        catch: () => new OAuth.LoginError({ reason: "discovery" }),
      });

      if (!url.searchParams.has("request_uri"))
        return yield* new OAuth.LoginError({ reason: "callback" });
      const expires = (yield* Clock.currentTimeMillis) + 300000;

      const saved = Schema.encodeResult(attemptJson)({
        sessionId,
        client: registration,
        redirect: redirectUri,
        did: identityInfo.did,
        issuer: metadata.issuer,
        audience: pds.href,
        endpoint: metadata.token_endpoint,
        continuation: input.continuation,
        expires,
      });

      if (Result.isFailure(saved)) return yield* new OAuth.StoreError();

      yield* storage(() => sessionStorage.setItem(attemptKey, saved.success));

      return url;
    }),
    completeLogin: Effect.fnUntraced(function* (params, input) {
      const attempt = yield* storage(() => {
        const value = sessionStorage.getItem(attemptKey);

        return Option.getOrUndefined(decodeAttempt(value));
      });

      const state = yield* oauth({
        try: () =>
          host.Promise.resolve(client.attempt(params.get("state") ?? "")),
        catch: () => new OAuth.StoreError(),
      });

      const redirect = client.findRedirectUrl();

      if (
        !redirect ||
        !attempt ||
        attempt.client !== registration ||
        attempt.redirect !== redirect ||
        state?.appState !== attempt.sessionId ||
        state.iss !== attempt.issuer ||
        params.get("iss") !== attempt.issuer ||
        Redacted.value(input.binding) !== Redacted.value(binding) ||
        (yield* Clock.currentTimeMillis) >= attempt.expires
      )
        return yield* new OAuth.LoginError({ reason: "callback" });

      const claimed = yield* storage(() => {
        const saved = decodeAttempt(sessionStorage.getItem(attemptKey));

        if (Option.isNone(saved) || saved.value.sessionId !== attempt.sessionId)
          return false;
        sessionStorage.removeItem(attemptKey);

        return true;
      });

      if (!claimed) return yield* new OAuth.LoginError({ reason: "callback" });

      exchanging = Option.some(attempt);

      const { session } = yield* oauth({
        try: () => client.callback(params, { redirect_uri: redirect }),
        catch: () =>
          new OAuth.LoginError({
            reason:
              params.get("error") === "access_denied" ? "denied" : "exchange",
          }),
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            exchanging = Option.none();
          }),
        ),
      );

      if (session.did !== attempt.did)
        return yield* new OAuth.LoginError({ reason: "identity" });
      const { sessionId, did, continuation } = attempt;

      const proof = yield* oauth({
        try: () => session.server.dpopKey.deriveJwkThumbprint(),
        catch: () => new OAuth.StoreError(),
      });

      const grant = { ...attempt, proof };
      const saved = Schema.encodeResult(grantJson)(grant);

      if (Result.isFailure(saved)) return yield* new OAuth.StoreError();

      yield* storage(() => localStorage.setItem(selectedKey, saved.success));
      active = grant;

      return { sessionId, did, continuation };
    }),
    restore: Effect.fnUntraced(function* (id) {
      const grant = yield* storage(selected);

      if (!grant || grant.sessionId !== id || !isActive(id))
        return yield* new OAuth.RestoreError({ reason: "closed" });

      const failure = (cause: unknown) =>
        new OAuth.RestoreError({
          reason:
            isExpectedSessionError(cause) || !isActive(id)
              ? "reauthorize"
              : "unavailable",
        });

      const checkGrant = Effect.gen(function* () {
        const proof = yield* oauth({
          try: () => client.proof(grant.did),
          catch: failure,
        });

        if (proof !== grant.proof)
          return yield* new OAuth.RestoreError({ reason: "reauthorize" });

        return undefined;
      });

      yield* checkGrant;

      const session = yield* oauth({
        try: () =>
          client.restoreBound(grant.did, (input, init) =>
            safeFetch(input, init, grant),
          ),
        catch: failure,
      });

      const info = yield* oauth({
        try: () => session.getTokenInfo(),
        catch: failure,
      });

      if (
        info.sub !== grant.did ||
        info.iss !== grant.issuer ||
        info.aud !== grant.audience
      )
        return yield* new OAuth.RestoreError({ reason: "reauthorize" });

      return {
        did: grant.did,
        scope: info.scope,
        origin: info.aud,
        send: Effect.fnUntraced(function* (url: string, init: RequestInit) {
          if (!isActive(id))
            return yield* new OAuth.RestoreError({ reason: "closed" });

          yield* checkGrant;

          const response = yield* oauth({
            try: () => session.fetchHandler(resourcePath(url), init),
            catch: failure,
          });

          if (response.type === "error" && !isActive(id))
            return yield* new OAuth.RestoreError({ reason: "reauthorize" });

          if (invalidToken(response)) {
            void response.body?.cancel();
            yield* checkGrant;

            return yield* failure(response);
          }

          return response;
        }),
      };
    }),
    signOut: Effect.fn("BrowserOAuth.signOut")(function* (id) {
      const grant = yield* storage(() => {
        const value = selected();

        if (value?.sessionId !== id) return undefined;
        localStorage.removeItem(selectedKey);
        active = undefined;

        return value;
      });

      if (!grant) return "already-closed" as const;
      // The browser SDK suppresses issuer errors, so it cannot confirm revocation.
      yield* oauth({
        try: () =>
          client
            .proof(grant.did)
            .then((proof) =>
              proof === grant.proof ? client.revoke(grant.did) : undefined,
            ),
        catch: () => new OAuth.RestoreError({ reason: "unavailable" }),
      }).pipe(Effect.timeoutOption(Duration.seconds(5)), Effect.ignore);

      return "unconfirmed" as const;
    }),
  } satisfies OAuth.Adapter;

  const sessions = yield* OAuth.Sessions.make(Effect.succeed(adapter));

  return Context.make(BrowserSession, page).pipe(
    Context.add(OAuth.Sessions, sessions),
  );
});

/**
 * Acquire one browser client and dispose it when the Layer closes. The
 * browser SDK owns PKCE, DPoP and refresh. Signing out clears selection
 * first and reports unconfirmed issuer cleanup.
 */
export const layer = (options: Options) =>
  Layer.effectContext(browser(options));
