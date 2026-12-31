import {
  asAtprotoDid,
  BrowserOAuthClient,
  type BrowserOAuthClientOptions,
  buildAtprotoLoopbackClientMetadata,
  isExpectedSessionError,
} from "@atproto/oauth-client-browser";
import { Syntax } from "effect-atproto";
import * as OAuth from "effect-atproto/oauth";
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
import { scope } from "./Status";

// A failed forced refresh can resolve with the original resource response.
const invalidToken = (response: Response) =>
  response.status === 401 &&
  /^(Bearer|DPoP) .*error="invalid_token"/u.test(
    response.headers.get("www-authenticate") ?? "",
  );

const Grant = Schema.Struct({
  sessionId: OAuth.SessionId,
  did: Syntax.Did,
  issuer: Schema.String,
  endpoint: Schema.String,
  audience: Schema.String,
});

const Attempt = Schema.Struct({
  ...Grant.fields,
  expires: Schema.Finite,
  continuation: Schema.String,
});

const selectedKey = "statusphere.selected";
const bindingKey = "statusphere.binding";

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

const oauth = <A, E>(options: {
  try: (signal: AbortSignal) => PromiseLike<A>;
  catch: (cause: unknown) => E;
}) =>
  Effect.callback<A, E>((resume, signal) => {
    void options.try(signal).then(
      (value) => resume(Effect.succeed(value)),
      (cause: unknown) => resume(Effect.fail(options.catch(cause))),
    );
  }).pipe(Effect.catchDefect((cause) => Effect.fail(options.catch(cause))));

export class Browser extends Context.Service<
  Browser,
  {
    readonly binding: Redacted.Redacted;
    readonly callback: Option.Option<URLSearchParams>;
    readonly selected: Effect.Effect<
      Option.Option<OAuth.SessionId>,
      OAuth.StoreError
    >;
    readonly navigate: (url: URL) => Effect.Effect<void, OAuth.LoginError>;
  }
>()("statusphere/Browser") {}

// The SDK persists PKCE and the proof key in IndexedDB. Check the initiating
// tab and attempt before allowing its callback to consume either.
class Client extends BrowserOAuthClient {
  proof(did: string) {
    return this.sessionGetter
      .getStored(asAtprotoDid(did))
      .then((stored) => stored?.dpopKey.deriveJwkThumbprint());
  }

  attempt(state: string) {
    return this.stateStore.get(state);
  }
}

const browser = Effect.fnUntraced(function* (
  host: NonNullable<Document["defaultView"]>,
) {
  const { location, history, localStorage, sessionStorage } = yield* storage(
    () => ({
      location: host.location,
      history: host.history,
      localStorage: host.localStorage,
      sessionStorage: host.sessionStorage,
    }),
  );

  const selected = () =>
    Option.getOrUndefined(decodeGrant(localStorage.getItem(selectedKey)));

  const binding = yield* storage(() => {
    const value = sessionStorage.getItem(bindingKey) ?? nonce();
    sessionStorage.setItem(bindingKey, value);

    return Redacted.make(value);
  });

  const attemptKey = "statusphere.login." + Redacted.value(binding);

  let active = yield* storage(selected);
  let exchanging = Option.none<typeof Grant.Type>();

  const safeFetch: NonNullable<BrowserOAuthClientOptions["safeFetch"]> = (
    input,
    init,
  ) => {
    const request = new Request(input, { ...init, redirect: "error" });
    const grant = Option.getOrUndefined(exchanging) ?? active;

    const form =
      request.method === "POST" &&
      Text.startsWith(
        request.headers.get("Content-Type") ?? "",
        "application/x-www-form-urlencoded",
      );

    const dispatch = (token: boolean) => {
      if (token && (!grant || grant.endpoint !== request.url))
        return host.Promise.resolve(Response.error());

      if (
        request.headers.has("authorization") ||
        (token && Option.isNone(exchanging))
      ) {
        if (
          !active ||
          selected()?.sessionId !== active.sessionId ||
          (!token &&
            new URL(request.url).origin !== new URL(active.audience).origin)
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

            if (active?.sessionId === grant.sessionId) active = undefined;

            if (selected()?.sessionId === grant.sessionId)
              localStorage.removeItem(selectedKey);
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
          handleResolver: "https://public.api.bsky.app",
          clientMetadata: buildAtprotoLoopbackClientMetadata({
            redirect_uris: [`http://127.0.0.1:${location.port}/`],
            scope,
          }),
          safeFetch,
        }),
    ),
    (owner) =>
      oauth({
        try: () => owner.dispose(),
        catch: () => new OAuth.StoreError(),
      }).pipe(Effect.orDie),
  );

  const callback = client.readCallbackParams();

  if (callback)
    history.replaceState(null, "", location.pathname + location.search);

  const page = Browser.of({
    binding,
    callback: Option.fromNullishOr(callback),
    selected: Effect.sync(() => Option.fromNullishOr(active?.sessionId)),
    navigate: Effect.fnUntraced(function* (url) {
      yield* Effect.sync(() => location.assign(url.href)).pipe(
        Effect.catchDefect(() =>
          Effect.fail(new OAuth.LoginError({ reason: "discovery" })),
        ),
      );
      // Returning from a canceled navigation leaves the page alive.
      yield* Effect.sleep(Duration.seconds(5));
    }),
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
            prompt: Schema.is(Syntax.Did)(input.account)
              ? "consent"
              : undefined,
          }),
        catch: () => new OAuth.LoginError({ reason: "discovery" }),
      });

      if (!url.searchParams.has("request_uri"))
        return yield* new OAuth.LoginError({ reason: "callback" });
      const expires = (yield* Clock.currentTimeMillis) + 300000;

      const saved = Schema.encodeResult(attemptJson)({
        sessionId,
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

      if (!grant || grant.sessionId !== id || active?.sessionId !== id)
        return yield* new OAuth.RestoreError({ reason: "closed" });

      const failure = (cause: unknown) =>
        new OAuth.RestoreError({
          reason:
            isExpectedSessionError(cause) || active?.sessionId !== id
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
        try: () => client.restore(grant.did),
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
          if (active?.sessionId !== id)
            return yield* new OAuth.RestoreError({ reason: "closed" });

          yield* checkGrant;
          // With an absolute URL the SDK can replay the body unsigned at
          // the former PDS after refresh. Keep every attempt on its signed path.
          const target = new URL(url);
          const path = Text.slice(target.pathname, 1) + target.search;

          const response = yield* oauth({
            try: () => session.fetchHandler(`/${path}`, init),
            catch: failure,
          });

          if (invalidToken(response)) {
            void response.body?.cancel();
            yield* checkGrant;

            return yield* failure(response);
          }

          return response;
        }),
      };
    }),
    signOut: Effect.fn("Browser.signOut")(function* (id) {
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

  return Context.make(Browser, page).pipe(
    Context.add(OAuth.Sessions, sessions),
  );
});

export const layer = (host: NonNullable<Document["defaultView"]>) =>
  Layer.effectContext(browser(host));
