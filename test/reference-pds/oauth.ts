import { JoseKey } from "@atproto/jwk-jose";
import {
  asAtprotoDid,
  asAtprotoOAuthScope,
  buildAtprotoLoopbackClientMetadata,
  isAtprotoOAuthScope,
  jwkPrivateSchema,
  requestLocalLock,
  type Fetch,
} from "@atproto/oauth-client";
import {
  NodeOAuthClient,
  type NodeSavedSession,
  type NodeSavedState,
} from "@atproto/oauth-client-node";
import Database from "better-sqlite3";
import {
  Array as Arr,
  Clock,
  Data,
  Effect,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";
import { Syntax, type XrpcClient } from "effect-atproto";
import * as OAuth from "effect-atproto/oauth";

class SessionError extends Data.TaggedError("SessionError")<{
  stage: "login" | "callback" | "restore" | "storage" | "cleanup" | "closed";
}> {}

const call = <A>(stage: SessionError["stage"], run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: () => new SessionError({ stage }) });

// A failed forced refresh can resolve with the original resource response.
const invalidToken = (response: Response) =>
  response.status === 401 &&
  /^(Bearer|DPoP) .*error="invalid_token"/u.test(
    response.headers.get("www-authenticate") ?? "",
  );

const Grant = Schema.fromJsonString(
  Schema.Struct({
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

const encode = Schema.encodeResult(Grant);
const decode = Schema.decodeUnknownResult(Grant);

type Row = {
  did: Syntax.Did;
  issuer: string;
  audience: string;
  client: string;
  endpoint: string;
  version: number;
  phase: "exchange" | "ready" | "rotating" | "closed" | "reauthorize";
  grant: unknown;
};

function credentials(row: Row): NodeSavedSession {
  const result = decode(row.grant);

  if (Result.isFailure(result)) throw new SessionError({ stage: "storage" });
  const { tokenSet, dpopJwk } = result.success;

  if (
    row.did !== tokenSet.sub ||
    row.issuer !== tokenSet.iss ||
    row.audience !== tokenSet.aud
  )
    throw new SessionError({ stage: "storage" });

  return {
    authMethod: { method: "none" },
    dpopJwk: jwkPrivateSchema.parse(dpopJwk),
    tokenSet: {
      ...tokenSet,
      sub: asAtprotoDid(tokenSet.sub),
      scope: asAtprotoOAuthScope(tokenSet.scope),
    },
  };
}

type Options = {
  file: string;
  origin: string;
  plcUrl: string;
  wire: Fetch;
  cleanupMs?: number;
  acknowledge?: (operation: "save" | "close") => boolean;
};

export function callbackFor(origin: string) {
  const callback = new URL("/callback", origin);
  callback.hostname = "127.0.0.1";

  return callback;
}

const storage = <A>(run: () => A) =>
  Effect.try({ try: run, catch: () => new OAuth.StoreError() });

// One client per grant keeps the SDK's DID-keyed store isolated.
const make = Effect.fnUntraced(function* (options: Options) {
  const db = yield* Effect.acquireRelease(
    storage(() => new Database(options.file)),
    (database) => Effect.sync(() => database.close()),
  );

  yield* storage(() =>
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, did TEXT NOT NULL, issuer TEXT NOT NULL, audience TEXT NOT NULL,
      client TEXT NOT NULL, endpoint TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
      phase TEXT NOT NULL, grant TEXT)`),
  );

  const owners = new Map<OAuth.SessionId, ReturnType<typeof owner>>();
  const attempts = new Map<string, OAuth.SessionId>();
  yield* Effect.addFinalizer(() =>
    Effect.forEach(
      owners.values(),
      (entry) =>
        call("cleanup", () => entry.client[Symbol.asyncDispose]()).pipe(
          Effect.orDie,
        ),
      { discard: true },
    ),
  );

  const open = (id: OAuth.SessionId) =>
    storage(() => {
      const existing = owners.get(id);

      if (existing) return existing;
      const entry = owner(options, db, id);
      owners.set(id, entry);

      return entry;
    });

  return {
    beginLogin: Effect.fnUntraced(function* (input) {
      if (!Redacted.value(input.binding))
        return yield* new OAuth.LoginError({ reason: "callback" });

      if (Arr.some(input.scopes, (scope) => scope !== "atproto"))
        return yield* new OAuth.LoginError({ reason: "scope" });

      const id = OAuth.SessionId.make(
        Base64Url.encode(SecureRandom.randomBytesUnsafe(24)),
      );

      const grant = yield* open(id);
      const { url, state } = yield* grant.beginLogin(input);
      attempts.set(state, id);

      return url;
    }),
    completeLogin: Effect.fnUntraced(function* (params, { binding }) {
      const state = params.get("state") ?? "";
      const id = attempts.get(state);

      if (!id) return yield* new OAuth.LoginError({ reason: "callback" });
      const grant = yield* open(id);

      return yield* grant.completeLogin(params, binding, () =>
        attempts.delete(state),
      );
    }),
    restore: (id) => open(id).pipe(Effect.flatMap((grant) => grant.restore())),
    signOut: (id) => open(id).pipe(Effect.flatMap((grant) => grant.signOut())),
  } satisfies OAuth.Adapter;
});

export const layer = (options: Options) => OAuth.Sessions.layer(make(options));

function owner(options: Options, db: Database.Database, id: OAuth.SessionId) {
  const origins = new Set([options.origin, options.plcUrl]);

  for (const origin of origins) {
    const target = new URL(origin);

    if (
      target.hostname !== "localhost" ||
      target.origin !== origin ||
      target.protocol !== "http:"
    )
      throw new SessionError({ stage: "login" });
  }

  const clientMetadata = buildAtprotoLoopbackClientMetadata({
    redirect_uris: [callbackFor(options.origin).href],
    scope: "atproto",
  });

  const pending = new Map<string, NodeSavedState>();
  let preparing = false;

  let login = Option.none<{
    did: Syntax.Did;
    issuer: string;
    audience: string;
    endpoint: string;
    binding: Redacted.Redacted;
    continuation: string;
    expires: number;
  }>();

  let rotation = Option.none<{
    version: number;
    done: ReturnType<typeof Promise.withResolvers<NodeSavedSession>>;
  }>();

  const select = db.prepare<[string], Row>(
    "SELECT * FROM sessions WHERE id = ?",
  );

  function read() {
    const row = select.get(id);

    if (!row || row.client !== clientMetadata.client_id)
      throw new SessionError({ stage: "storage" });

    return row;
  }

  const close = db.transaction(() => {
    const row = read();

    if (row.phase === "closed") return undefined;
    db.prepare("UPDATE sessions SET phase='closed', grant=NULL WHERE id=?").run(
      id,
    );

    return row;
  });

  function save(did: string, value: NodeSavedSession) {
    const row = read();
    const { tokenSet } = value;

    if (
      did !== row.did ||
      tokenSet.sub !== did ||
      tokenSet.iss !== row.issuer ||
      tokenSet.aud !== row.audience ||
      !isAtprotoOAuthScope(tokenSet.scope)
    )
      throw new SessionError({ stage: "storage" });

    // A rotation that loses to local sign-out may only supply the revocation token.
    const current = Option.getOrUndefined(rotation);
    rotation = Option.none();

    if (row.phase === "closed" && current) {
      current.done.resolve(value);

      return;
    }

    // The SDK includes undefined keys even when the issuer omits these fields.
    const { refresh_token, expires_at, ...required } = tokenSet;

    const stored: typeof tokenSet = required;

    if (refresh_token !== undefined) stored.refresh_token = refresh_token;

    if (expires_at !== undefined) stored.expires_at = expires_at;

    const encoded = encode({ dpopJwk: value.dpopJwk, tokenSet: stored });

    if (Result.isFailure(encoded)) throw new SessionError({ stage: "storage" });
    const version = current?.version ?? 0;

    const saved = db
      .prepare(`UPDATE sessions SET phase='ready', version=version+1, grant=?
      WHERE id=? AND version=? AND phase=?`)
      .run(encoded.success, id, version, current ? "rotating" : "exchange");

    if (options.acknowledge?.("save") === false) {
      const committed = read();

      if (
        committed.phase !== "ready" ||
        committed.version !== version + 1 ||
        committed.grant !== encoded.success
      )
        throw new SessionError({ stage: "storage" });
    } else if (saved.changes !== 1)
      throw new SessionError({ stage: "storage" });

    current?.done.resolve(value);
  }

  function guard(request: Request) {
    if (!origins.has(new URL(request.url).origin))
      throw new SessionError({ stage: "login" });
    request.signal.throwIfAborted();

    if (preparing) return undefined;
    const row = read();

    if (
      request.headers.has("authorization") &&
      (row.phase !== "ready" ||
        new URL(request.url).origin !== new URL(row.audience).origin)
    )
      throw new SessionError({ stage: "closed" });

    // Claim the refresh before the first token POST. Only this owner's SDK
    // nonce retry can reuse that claim while the SDK holds its per-DID lock.
    if (request.url !== row.endpoint) {
      if (
        request.method === "POST" &&
        request.headers.has("dpop") &&
        !request.headers.has("authorization") &&
        row.phase !== "closed"
      )
        throw new SessionError({ stage: "storage" });

      return undefined;
    }

    if (row.phase === "exchange") return row;

    if (
      row.phase === "rotating" &&
      Option.getOrUndefined(rotation)?.version === row.version
    )
      return row;

    const claim = db
      .prepare(`UPDATE sessions SET phase='rotating'
      WHERE id=? AND phase='ready' AND version=?`)
      .run(id, row.version);

    if (claim.changes !== 1) throw new SessionError({ stage: "closed" });
    rotation = Option.some({
      version: row.version,
      done: Promise.withResolvers<NodeSavedSession>(),
    });

    return row;
  }

  const { wire } = options;

  const safeFetch: Fetch = (input, init) => {
    const request = new Request(input, { ...init, redirect: "error" });
    const exchange = guard(request);

    return wire(request, { redirect: "error" })
      .then((response) => {
        if (
          response.redirected ||
          (response.status >= 300 && response.status < 400) ||
          (request.headers.has("dpop") && !response.headers.get("DPoP-Nonce"))
        ) {
          void response.body?.cancel().catch(() => undefined);
          throw new SessionError({ stage: "storage" });
        }

        if (!exchange) return response;

        if (!response.ok) {
          if (response.status !== 400 && response.status !== 401)
            rotation = Option.none();

          return response;
        }

        // OAuthServerAgent.refresh substitutes the old sub in its result.
        return response
          .clone()
          .json()
          .catch(() => null)
          .then((raw) => {
            if (OAuth.matchesGrant(exchange.did)(raw)) return response;
            void response.body?.cancel().catch(() => undefined);
            rotation = Option.none();
            db.prepare(
              "UPDATE sessions SET phase='reauthorize', grant=NULL WHERE id=? AND phase IN ('exchange','rotating') AND version=?",
            ).run(id, exchange.version);
            throw new OAuth.RestoreError({ reason: "reauthorize" });
          });
      })
      .catch((cause: unknown) => {
        // A failed exchange cannot still have a live owner. The durable claim
        // stops this process and a restarted process from replaying the grant.
        if (exchange) rotation = Option.none();

        throw cause;
      });
  };

  const client = new NodeOAuthClient({
    clientMetadata,
    allowHttp: true,
    fetch: safeFetch,
    safeFetch,
    requestLock: requestLocalLock,
    plcDirectoryUrl: options.plcUrl,
    handleResolver: options.origin,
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
      get: (did) => {
        const row = read();

        if (row.did !== did || row.phase !== "ready") return undefined;

        return credentials(row);
      },
      set: save,
      del: () => {
        close();
      },
    },
  });

  const beginLogin = Effect.fn("NodeOAuth.beginLogin")(function* (
    input: OAuth.LoginOptions,
  ) {
    preparing = true;

    const { identityInfo, metadata, pds } = yield* Effect.tryPromise({
      try: () => client.oauthResolver.resolveFromIdentity(input.account),
      catch: () => new OAuth.LoginError({ reason: "discovery" }),
    });

    if (
      !Schema.is(Syntax.Did)(identityInfo.did) ||
      metadata.issuer !== options.origin ||
      !metadata.pushed_authorization_request_endpoint ||
      pds.origin !== options.origin
    )
      return yield* new OAuth.LoginError({ reason: "identity" });

    const url = yield* Effect.tryPromise({
      try: () => client.authorize(identityInfo.did),
      catch: () => new OAuth.LoginError({ reason: "discovery" }),
    });

    preparing = false;
    const [state] = pending.keys();

    if (
      !state ||
      url.origin !== options.origin ||
      !url.searchParams.has("request_uri")
    )
      return yield* new OAuth.LoginError({ reason: "identity" });
    login = Option.some({
      did: identityInfo.did,
      issuer: metadata.issuer,
      audience: pds.href,
      endpoint: metadata.token_endpoint,
      binding: input.binding,
      continuation: input.continuation,
      expires: (yield* Clock.currentTimeMillis) + 300000,
    });

    return { url, state };
  });

  const completeLogin = Effect.fn("NodeOAuth.completeLogin")(function* (
    params: URLSearchParams,
    binding: Redacted.Redacted,
    claim: () => boolean,
  ) {
    const attempt = Option.getOrUndefined(login);
    const state = params.get("state");

    if (
      !attempt ||
      Redacted.value(attempt.binding) !== Redacted.value(binding) ||
      !state ||
      pending.get(state)?.iss !== attempt.issuer ||
      params.get("iss") !== attempt.issuer ||
      (yield* Clock.currentTimeMillis) >= attempt.expires ||
      !claim()
    )
      return yield* new OAuth.LoginError({ reason: "callback" });
    login = Option.none();

    if (params.has("error")) {
      pending.delete(state);

      return yield* new OAuth.LoginError({
        reason: params.get("error") === "access_denied" ? "denied" : "callback",
      });
    }

    yield* storage(() =>
      db
        .prepare(`INSERT INTO sessions
      (id,did,issuer,audience,client,endpoint,phase) VALUES(?,?,?,?,?,?,'exchange')`)
        .run(
          id,
          attempt.did,
          attempt.issuer,
          attempt.audience,
          clientMetadata.client_id,
          attempt.endpoint,
        ),
    );
    yield* call("callback", () => client.callback(params)).pipe(
      Effect.catch(() =>
        storage(read).pipe(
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

    return {
      sessionId: id,
      did: attempt.did,
      continuation: attempt.continuation,
    };
  });

  const failure = Effect.fnUntraced(function* () {
    const row = yield* storage(read);

    if (row.phase === "closed")
      return yield* new OAuth.RestoreError({ reason: "closed" });

    if (row.phase === "ready")
      return yield* new OAuth.RestoreError({ reason: "unavailable" });

    if (row.phase === "rotating" && Option.isSome(rotation))
      return yield* new OAuth.RestoreError({ reason: "refresh-in-progress" });

    return yield* new OAuth.RestoreError({ reason: "reauthorize" });
  });

  const restore = Effect.fn("NodeOAuth.restore")(function* () {
    const row = yield* storage(read);

    if (row.phase !== "ready") return yield* failure();
    yield* storage(() => credentials(row));

    const session = yield* call("restore", () => client.restore(row.did)).pipe(
      Effect.catch(failure),
    );

    const info = yield* call("restore", () => session.getTokenInfo()).pipe(
      Effect.catch(failure),
    );

    if (
      info.sub !== row.did ||
      info.iss !== row.issuer ||
      info.aud !== row.audience
    )
      return yield* new OAuth.RestoreError({ reason: "reauthorize" });
    const transport: XrpcClient.OAuthSession = session;

    return {
      did: row.did,
      origin: info.aud,
      scope: info.scope,
      send: Effect.fnUntraced(function* (url: string, init: RequestInit) {
        const response = yield* call("restore", () =>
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
    const row = yield* Effect.try({
      try: () => {
        const previous = close.immediate();

        if (previous && options.acknowledge?.("close") === false) {
          const committed = read();

          if (committed.phase !== "closed" || committed.grant !== null)
            throw new SessionError({ stage: "storage" });
        }

        return previous;
      },
      catch: () => new OAuth.StoreError(),
    });

    if (!row) return "already-closed" as const;

    const cleanup = Effect.gen(function* () {
      const current = Option.getOrUndefined(rotation);

      if (row.phase === "reauthorize" || (row.phase === "rotating" && !current))
        return "unconfirmed" as const;

      const value = current
        ? yield* call("cleanup", () => current.done.promise)
        : yield* Effect.try({
            try: () => credentials(row),
            catch: () => new SessionError({ stage: "cleanup" }),
          });

      const { tokenSet, dpopJwk } = value;
      const key = yield* call("cleanup", () => JoseKey.fromJWK(dpopJwk));

      const agent = yield* call("cleanup", () =>
        client.serverFactory.fromIssuer(tokenSet.iss, { method: "none" }, key),
      );

      if (!agent.serverMetadata.revocation_endpoint)
        return "unsupported" as const;
      yield* call("cleanup", () =>
        agent.request("revocation", {
          token: tokenSet.refresh_token ?? tokenSet.access_token,
        }),
      );

      return "acknowledged" as const;
    });

    return yield* cleanup.pipe(
      Effect.timeoutOption(options.cleanupMs ?? 5000),
      Effect.map(Option.getOrElse(() => "unconfirmed" as const)),
      Effect.orElseSucceed(() => "unconfirmed" as const),
    );
  });

  return { beginLogin, completeLogin, restore, signOut, client };
}
