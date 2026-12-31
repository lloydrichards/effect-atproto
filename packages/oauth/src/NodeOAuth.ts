/**
 * Run OAuth in Node with {@link layer}. Supply a protected {@link Store} shared
 * by all workers and a fetch transport that enforces your network policy.
 *
 * ## Quickstart
 *
 * **Example** (Provide durable storage for a registration)
 *
 * ```ts
 * import { Layer } from "effect";
 * import { layer, Store, type Options } from "effect-atproto/oauth/node";
 *
 * const live = (options: Options, store: Store["Service"]) =>
 *   layer(options).pipe(Layer.provide(Layer.succeed(Store, store)));
 * ```
 */

import {
  asAtprotoDid,
  asAtprotoOAuthScope,
  isAtprotoOAuthScope,
  JoseKey,
  jwkPrivateSchema,
  NodeOAuthClient,
  requestLocalLock,
  type Fetch,
  type NodeOAuthClientOptions,
  type NodeSavedSession,
  type NodeSavedState,
} from "@atproto/oauth-client-node";
import { invalidToken, oauth } from "./internal/sdk.js";
import { Syntax } from "#core";
import {
  Array as Arr,
  Clock,
  Context,
  Deferred,
  Effect,
  Layer,
  ManagedRuntime,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import * as OAuth from "./OAuth.js";

/**
 * Configure one client registration. Provide an SSRF-protected `safeFetch`
 * such as `createSafeFetch()` from `@atproto-labs/fetch-node`. Its lifetime
 * belongs to the application. Enable HTTP only for isolated development with
 * an origin allowlist. Remote cleanup defaults to five seconds.
 */
export interface Options extends Pick<
  NodeOAuthClientOptions,
  | "clientMetadata"
  | "keyset"
  | "plcDirectoryUrl"
  | "handleResolver"
  | "allowHttp"
  | "requestLock"
> {
  readonly safeFetch: Fetch;
  readonly cleanupMs?: number;
}

const bindingFields = {
  did: Syntax.Did,
  issuer: Schema.NonEmptyString,
  audience: Schema.NonEmptyString,
  client: Schema.NonEmptyString,
  endpoint: Schema.NonEmptyString,
};

/**
 * Decode a stored grant after decryption. A missing credential is encoded
 * as null. The credential contains tokens and the private proof key.
 * Protect it at rest. Redaction only prevents accidental display.
 */
export const Grant = Schema.Struct({
  ...bindingFields,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  phase: Schema.Literals([
    "exchange",
    "ready",
    "rotating",
    "closed",
    "reauthorize",
  ]),
  grant: Schema.OptionFromNullOr(
    Schema.RedactedFromValue(Schema.NonEmptyString),
  ),
});

/** A decoded {@link Grant} with the original identity binding and credential version. */
export type Grant = typeof Grant.Type;

/**
 * Durable storage for one registration. Encrypt attempts and grants and
 * authenticate their association with the key. All readers must see
 * committed writes. A failed operation must return an OAuth store error.
 */
export class Store extends Context.Service<
  Store,
  {
    /** Insert a unique state with a protected verifier and key. Purge at expiry (Unix milliseconds). */
    readonly saveAttempt: (
      state: string,
      data: Redacted.Redacted,
      expires: number,
    ) => Effect.Effect<void, OAuth.StoreError>;
    /** Read an attempt without consuming it on an invalid callback. */
    readonly loadAttempt: (
      state: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted>, OAuth.StoreError>;
    /** Atomically delete the attempt. Only the first claimant may return true. */
    readonly claimAttempt: (
      state: string,
    ) => Effect.Effect<boolean, OAuth.StoreError>;
    /** Insert a fresh exchange row. Reject an existing ID. */
    readonly create: (
      id: OAuth.SessionId,
      grant: Grant,
    ) => Effect.Effect<void, OAuth.StoreError>;
    /** Load one authorization, including its immutable identity binding. */
    readonly read: (
      id: OAuth.SessionId,
    ) => Effect.Effect<Option.Option<Grant>, OAuth.StoreError>;
    /** Atomically replace only the matching phase and version. Return false if another writer won. */
    readonly compareAndSet: (
      id: OAuth.SessionId,
      expected: Grant,
      next: Grant,
    ) => Effect.Effect<boolean, OAuth.StoreError>;
  }
>()("effect-atproto/oauth/node/Store") {}

const AuthMethod = Schema.Union([
  Schema.Struct({ method: Schema.Literal("none") }),
  Schema.Struct({
    method: Schema.Literal("private_key_jwt"),
    kid: Schema.NonEmptyString,
  }),
]);

const Attempt = Schema.fromJsonString(
  Schema.Struct({
    ...bindingFields,
    sessionId: OAuth.SessionId,
    redirect: Schema.NonEmptyString,
    binding: Schema.NonEmptyString,
    continuation: Schema.String,
    expires: Schema.Finite,
    verifier: Schema.NonEmptyString,
    authMethod: AuthMethod,
    dpopJwk: Schema.Unknown,
  }),
);

const Credentials = Schema.fromJsonString(
  Schema.Struct({
    authMethod: AuthMethod,
    dpopJwk: Schema.Unknown,
    tokenSet: Schema.Struct({
      sub: Schema.String,
      iss: Schema.String,
      aud: Schema.String,
      scope: Schema.String,
      token_type: Schema.Literal("DPoP"),
      access_token: Schema.NonEmptyString,
      refresh_token: Schema.optionalKey(Schema.NonEmptyString),
      expires_at: Schema.optionalKey(Schema.String),
    }),
  }),
);

const storage = <A>(run: () => A) =>
  Effect.sync(run).pipe(
    Effect.catchDefect(() => Effect.fail(new OAuth.StoreError())),
  );

const call = <A>(run: () => PromiseLike<A>) =>
  oauth({ try: run, catch: () => new OAuth.StoreError() });

const credentials = Effect.fnUntraced(function* (row: Grant) {
  const result = Schema.decodeUnknownResult(Credentials)(
    Option.getOrUndefined(Option.map(row.grant, Redacted.value)),
  );

  if (Result.isFailure(result)) return yield* new OAuth.StoreError();
  const { tokenSet, dpopJwk, authMethod } = result.success;

  if (
    row.did !== tokenSet.sub ||
    row.issuer !== tokenSet.iss ||
    row.audience !== tokenSet.aud
  )
    return yield* new OAuth.StoreError();

  return yield* storage((): NodeSavedSession => ({
    authMethod,
    dpopJwk: jwkPrivateSchema.parse(dpopJwk),
    tokenSet: {
      ...tokenSet,
      sub: asAtprotoDid(tokenSet.sub),
      scope: asAtprotoOAuthScope(tokenSet.scope),
    },
  }));
});

const dispose = (client: NodeOAuthClient) =>
  call(() => client[Symbol.asyncDispose]()).pipe(Effect.orDie);

const make = Effect.fnUntraced(function* (options: Options) {
  const store = yield* Store;

  // Scope SDK callback fibers to the Layer so they cannot outlive the store.
  const runtime = yield* Effect.acquireRelease(
    Effect.sync(() => ManagedRuntime.make(Layer.empty)),
    (callbacks) => callbacks.disposeEffect,
  );

  // The SDK keys sessions by DID. Each owner therefore exposes only one grant.
  function owner(id: OAuth.SessionId, preparing = false) {
    const { safeFetch: wire, cleanupMs, ...config } = options;
    const pending = new Map<string, NodeSavedState>();

    let rotation = Option.none<{
      version: number;
      done: Deferred.Deferred<NodeSavedSession>;
    }>();

    const read = Effect.gen(function* () {
      const result = yield* store.read(id);

      if (
        Option.isNone(result) ||
        result.value.client !== config.clientMetadata.client_id
      )
        return yield* new OAuth.StoreError();

      return result.value;
    });

    // After a lost acknowledgement, accept only the exact intended commit.
    // A competing refresh claim must never count as this owner's claim.
    const commit = (previous: Grant, next: Grant) =>
      store.compareAndSet(id, previous, next).pipe(
        Effect.catch(() =>
          read.pipe(
            Effect.map(
              (actual) =>
                actual.phase === next.phase &&
                actual.version === next.version &&
                Option.getOrUndefined(
                  Option.map(actual.grant, Redacted.value),
                ) ===
                  Option.getOrUndefined(Option.map(next.grant, Redacted.value)),
            ),
          ),
        ),
        Effect.flatMap((saved) =>
          saved ? Effect.void : Effect.fail(new OAuth.StoreError()),
        ),
      );

    const close = Effect.gen(function* () {
      const row = yield* read;

      if (row.phase === "closed") return undefined;
      yield* commit(row, { ...row, phase: "closed", grant: Option.none() });

      return row;
    });

    const save = Effect.fnUntraced(function* (
      did: string,
      value: NodeSavedSession,
    ) {
      const row = yield* read;
      const { tokenSet } = value;

      if (
        did !== row.did ||
        tokenSet.sub !== did ||
        tokenSet.iss !== row.issuer ||
        tokenSet.aud !== row.audience ||
        !isAtprotoOAuthScope(tokenSet.scope)
      )
        return yield* new OAuth.StoreError();

      const current = Option.getOrUndefined(rotation);

      // A rotation that loses to local sign-out may only supply the revocation token.
      if (row.phase === "closed" && current) {
        rotation = Option.none();
        yield* Deferred.succeed(current.done, value);

        return undefined;
      }

      if (
        row.phase !== (current ? "rotating" : "exchange") ||
        row.version !== (current?.version ?? 0)
      )
        return yield* new OAuth.StoreError();

      // The SDK includes undefined keys even when the issuer omits these fields.
      const { refresh_token, expires_at, ...required } = tokenSet;
      const stored: typeof tokenSet = required;

      if (refresh_token !== undefined) stored.refresh_token = refresh_token;

      if (expires_at !== undefined) stored.expires_at = expires_at;

      const encoded = Schema.encodeResult(Credentials)({
        ...value,
        tokenSet: stored,
      });

      if (Result.isFailure(encoded)) return yield* new OAuth.StoreError();
      yield* commit(row, {
        ...row,
        phase: "ready",
        version: row.version + 1,
        grant: Option.some(Redacted.make(encoded.success)),
      });
      rotation = Option.none();

      if (current) yield* Deferred.succeed(current.done, value);

      return undefined;
    });

    const guard = Effect.fnUntraced(function* (request: Request) {
      if (preparing) return undefined;
      const row = yield* read;

      if (request.headers.has("authorization")) {
        if (
          row.phase !== "ready" ||
          new URL(request.url).origin !== new URL(row.audience).origin
        )
          return yield* new OAuth.StoreError();

        return undefined;
      }

      if (request.url !== row.endpoint) {
        if (
          request.method === "POST" &&
          request.headers.has("dpop") &&
          row.phase !== "closed"
        )
          return yield* new OAuth.StoreError();

        return undefined;
      }

      if (row.phase === "exchange") return row;

      if (
        row.phase === "rotating" &&
        Option.getOrUndefined(rotation)?.version === row.version
      )
        return row;

      // Compare the actual refresh token as well as the version. A different
      // worker could have committed a rotation since the SDK loaded this session.
      if (row.phase !== "ready") return yield* new OAuth.StoreError();
      const token = (yield* credentials(row)).tokenSet.refresh_token;
      const body = yield* call(() => request.clone().text());

      if (!token || new URLSearchParams(body).get("refresh_token") !== token)
        return yield* new OAuth.StoreError();
      const claimed = { ...row, phase: "rotating" } as const;

      if (!(yield* store.compareAndSet(id, row, claimed)))
        return yield* new OAuth.StoreError();
      rotation = Option.some({
        version: row.version,
        done: yield* Deferred.make<NodeSavedSession>(),
      });

      return claimed;
    });

    const safeFetch: Fetch = (input, init) => {
      const request = new Request(input, { ...init, redirect: "error" });

      return runtime.runPromise(
        Effect.gen(function* () {
          const exchange = yield* guard(request);

          const response = yield* call(() =>
            wire(request, { redirect: "error" }),
          );

          if (
            response.redirected ||
            (response.status >= 300 && response.status < 400) ||
            (request.headers.has("dpop") && !response.headers.get("DPoP-Nonce"))
          ) {
            void response.body?.cancel().catch(() => undefined);

            return yield* new OAuth.StoreError();
          }

          if (!exchange || !response.ok) return response;

          // OAuthServerAgent.refresh substitutes the previous DID in its result.
          const raw: unknown = yield* call(() => response.clone().json()).pipe(
            Effect.orElseSucceed(() => null),
          );

          if (OAuth.matchesGrant(exchange.did)(raw)) return response;
          void response.body?.cancel().catch(() => undefined);
          rotation = Option.none();
          yield* commit(exchange, {
            ...exchange,
            phase: "reauthorize",
            grant: Option.none(),
          });

          return yield* new OAuth.RestoreError({ reason: "reauthorize" });
        }),
      );
    };

    const lock = config.requestLock ?? requestLocalLock;

    const release = () => {
      rotation = Option.none();
    };

    const client = new NodeOAuthClient({
      ...config,
      fetch: safeFetch,
      safeFetch,
      // Only a nonce retry inside this SDK operation can reuse a claim.
      // An interrupted or failed exchange leaves its durable marker behind.
      requestLock: (name, run) =>
        lock(name, () => {
          const operation = run();

          if (Predicate.isPromiseLike(operation))
            void operation.then(release, release);

          return operation;
        }),
      stateStore: {
        get: (key) => pending.get(key),
        set: (key, value) => {
          pending.set(key, value);
        },
        del: (key) => {
          pending.delete(key);
        },
      },
      sessionStore: {
        get: (did) =>
          runtime.runPromise(
            read.pipe(
              Effect.flatMap((row) =>
                row.did === did && row.phase === "ready"
                  ? credentials(row)
                  : Effect.undefined,
              ),
            ),
          ),
        set: (did, value) => runtime.runPromise(save(did, value)),
        del: () => runtime.runPromise(Effect.asVoid(close)),
      },
    });

    const failure = Effect.fnUntraced(function* () {
      const row = yield* read;

      if (row.phase === "closed")
        return yield* new OAuth.RestoreError({ reason: "closed" });

      if (row.phase === "ready")
        return yield* new OAuth.RestoreError({ reason: "unavailable" });

      if (row.phase === "rotating" && Option.isSome(rotation))
        return yield* new OAuth.RestoreError({ reason: "refresh-in-progress" });

      return yield* new OAuth.RestoreError({ reason: "reauthorize" });
    });

    const restore = Effect.fn("NodeOAuth.restore")(function* () {
      const row = yield* read;

      if (row.phase !== "ready") return yield* failure();
      yield* credentials(row);

      const session = yield* call(() => client.restore(row.did)).pipe(
        Effect.catch(failure),
      );

      const info = yield* call(() => session.getTokenInfo()).pipe(
        Effect.catch(failure),
      );

      if (
        info.sub !== row.did ||
        info.iss !== row.issuer ||
        info.aud !== row.audience
      )
        return yield* new OAuth.RestoreError({ reason: "reauthorize" });
      const transport: OAuth.Session = session;

      return {
        did: row.did,
        origin: info.aud,
        scope: info.scope,
        send: Effect.fnUntraced(function* (url: string, init: RequestInit) {
          const response = yield* call(() =>
            transport.fetchHandler(url, init),
          ).pipe(Effect.catch(failure));

          if (invalidToken(response)) {
            void response.body?.cancel();

            return yield* failure();
          }

          return response;
        }),
      };
    });

    const signOut = Effect.fn("NodeOAuth.signOut")(function* () {
      const row = yield* close;

      if (!row) return "already-closed" as const;

      const cleanup = Effect.gen(function* () {
        const current = Option.getOrUndefined(rotation);

        if (
          row.phase === "reauthorize" ||
          (row.phase === "rotating" && !current)
        )
          return "unconfirmed" as const;

        const value = current
          ? yield* Deferred.await(current.done)
          : yield* credentials(row);

        const { tokenSet, dpopJwk, authMethod } = value;
        const key = yield* call(() => JoseKey.fromJWK(dpopJwk));

        const agent = yield* call(() =>
          client.serverFactory.fromIssuer(tokenSet.iss, authMethod, key),
        );

        if (!agent.serverMetadata.revocation_endpoint)
          return "unsupported" as const;
        yield* call(() =>
          agent.request("revocation", {
            token: tokenSet.refresh_token ?? tokenSet.access_token,
          }),
        );

        return "acknowledged" as const;
      });

      return yield* cleanup.pipe(
        Effect.timeoutOption(cleanupMs ?? 5000),
        Effect.map(Option.getOrElse(() => "unconfirmed" as const)),
        Effect.orElseSucceed(() => "unconfirmed" as const),
      );
    });

    return { client, pending, read, restore, signOut };
  }

  const owners = new Map<OAuth.SessionId, ReturnType<typeof owner>>();

  const {
    client_id: registration,
    redirect_uris: [redirect],
  } = options.clientMetadata;

  if (!registration) return yield* new OAuth.StoreError();
  yield* Effect.addFinalizer(() =>
    Effect.forEach(owners.values(), (entry) => dispose(entry.client), {
      discard: true,
    }),
  );

  const open = Effect.fnUntraced(function* (id: OAuth.SessionId) {
    const grant = yield* store.read(id);

    if (Option.isNone(grant) || grant.value.client !== registration)
      return yield* new OAuth.StoreError();

    return yield* storage(() => {
      const existing = owners.get(id);

      if (existing) return existing;
      const entry = owner(id);
      owners.set(id, entry);

      return entry;
    });
  });

  // Pending attempts survive disposal. Rebuild a short-lived SDK client for
  // each half of the redirect, independent of the worker serving the request.
  const temporary = (id: OAuth.SessionId, preparing = false) =>
    Effect.acquireRelease(
      storage(() => owner(id, preparing)),
      (entry) => dispose(entry.client),
    );

  return {
    beginLogin: Effect.fnUntraced(function* (input: OAuth.LoginOptions) {
      if (!Redacted.value(input.binding))
        return yield* new OAuth.LoginError({ reason: "callback" });

      const id = OAuth.SessionId.make(
        Base64Url.encode(SecureRandom.randomBytesUnsafe(24)),
      );

      const { client, pending } = yield* temporary(id, true);

      const { identityInfo, metadata, pds } = yield* oauth({
        try: (signal) =>
          client.oauthResolver.resolveFromIdentity(input.account, { signal }),
        catch: () => new OAuth.LoginError({ reason: "discovery" }),
      });

      if (
        !Schema.is(Syntax.Did)(identityInfo.did) ||
        !metadata.pushed_authorization_request_endpoint
      )
        return yield* new OAuth.LoginError({ reason: "identity" });

      const url = yield* oauth({
        try: (signal) =>
          client.authorize(identityInfo.did, {
            scope: Arr.join(input.scopes, " "),
            signal,
          }),
        catch: () => new OAuth.LoginError({ reason: "discovery" }),
      });

      const [entry] = pending;

      if (
        !entry ||
        entry[1].iss !== metadata.issuer ||
        !url.searchParams.has("request_uri")
      )
        return yield* new OAuth.LoginError({ reason: "identity" });
      const [state, data] = entry;
      const expires = (yield* Clock.currentTimeMillis) + 300000;

      const encoded = Schema.encodeResult(Attempt)({
        sessionId: id,
        did: identityInfo.did,
        issuer: metadata.issuer,
        audience: pds.href,
        endpoint: metadata.token_endpoint,
        client: registration,
        redirect,
        binding: Redacted.value(input.binding),
        continuation: input.continuation,
        expires,
        verifier: data.verifier,
        authMethod: data.authMethod,
        dpopJwk: data.dpopJwk,
      });

      if (Result.isFailure(encoded)) return yield* new OAuth.StoreError();
      yield* store.saveAttempt(state, Redacted.make(encoded.success), expires);

      return url;
    }, Effect.scoped),
    completeLogin: Effect.fnUntraced(function* (
      params: URLSearchParams,
      { binding }: Pick<OAuth.LoginOptions, "binding">,
    ) {
      const state = params.get("state") ?? "";
      const saved = yield* store.loadAttempt(state);

      if (Option.isNone(saved))
        return yield* new OAuth.LoginError({ reason: "callback" });

      const decoded = Schema.decodeResult(Attempt)(Redacted.value(saved.value));

      if (Result.isFailure(decoded)) return yield* new OAuth.StoreError();
      const attempt = decoded.success;

      if (
        attempt.binding !== Redacted.value(binding) ||
        attempt.issuer !== params.get("iss") ||
        attempt.client !== registration ||
        attempt.redirect !== redirect ||
        (yield* Clock.currentTimeMillis) >= attempt.expires ||
        !(yield* store.claimAttempt(state))
      )
        return yield* new OAuth.LoginError({ reason: "callback" });

      if (params.has("error"))
        return yield* new OAuth.LoginError({
          reason:
            params.get("error") === "access_denied" ? "denied" : "callback",
        });

      const id = attempt.sessionId;

      const { client, pending, read } = yield* temporary(id);
      pending.set(state, {
        iss: attempt.issuer,
        verifier: attempt.verifier,
        authMethod: attempt.authMethod,
        dpopJwk: yield* storage(() => jwkPrivateSchema.parse(attempt.dpopJwk)),
      });
      const { did, issuer, audience, endpoint, continuation } = attempt;
      yield* store.create(id, {
        did,
        issuer,
        audience,
        endpoint,
        client: registration,
        version: 0,
        phase: "exchange",
        grant: Option.none(),
      });
      yield* call(() => client.callback(params)).pipe(
        Effect.catch(() =>
          read.pipe(
            Effect.flatMap((row) =>
              Effect.fail(
                new OAuth.LoginError({
                  reason: row.phase === "reauthorize" ? "identity" : "exchange",
                }),
              ),
            ),
          ),
        ),
      );

      return { sessionId: id, did, continuation };
    }, Effect.scoped),
    restore: (id) => open(id).pipe(Effect.flatMap((entry) => entry.restore())),
    signOut: (id) =>
      open(id).pipe(
        Effect.flatMap((entry) => entry.signOut()),
        Effect.ensuring(
          Effect.suspend(() => {
            const entry = owners.get(id);
            owners.delete(id);

            return entry ? dispose(entry.client) : Effect.void;
          }),
        ),
      ),
  } satisfies OAuth.Adapter;
});

/**
 * Provide the shared sessions service using the application's {@link Store}.
 * Each authorization has a separate client, even for grants with the same DID.
 * A lost refresh response leaves the claim in place and requires a new login.
 */
export const layer = (options: Options) => OAuth.Sessions.layer(make(options));
