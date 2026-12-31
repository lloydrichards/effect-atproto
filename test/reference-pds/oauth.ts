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
import { Clock, Data, Effect, Option, Result, Schema } from "effect";
import { XrpcClient } from "../../packages/core/dist/index.js";

export class SessionError extends Data.TaggedError("SessionError")<{
  stage: "login" | "callback" | "restore" | "storage" | "cleanup" | "closed";
}> {}

const call = <A>(stage: SessionError["stage"], run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: () => new SessionError({ stage }) });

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
  did: string;
  issuer: string;
  audience: string;
  client: string;
  endpoint: string;
  version: number;
  phase: "exchange" | "ready" | "rotating" | "closed";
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

// One owner per authorization. Only this loopback fixture enables HTTP.
export function openOAuth(options: Options) {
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

  const db = new Database(options.file);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, did TEXT NOT NULL, issuer TEXT NOT NULL, audience TEXT NOT NULL,
    client TEXT NOT NULL, endpoint TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
    phase TEXT NOT NULL, grant TEXT)`);

  const clientMetadata = buildAtprotoLoopbackClientMetadata({
    redirect_uris: [callbackFor(options.origin).href],
    scope: "atproto",
  });

  const pending = new Map<string, NodeSavedState>();
  let sessionId = Option.none<string>();

  let login = Option.none<{
    did: string;
    issuer: string;
    audience: string;
    endpoint: string;
    binding: string;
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
    const row = Option.isSome(sessionId) && select.get(sessionId.value);

    if (!row || row.client !== clientMetadata.client_id)
      throw new SessionError({ stage: "storage" });

    return row;
  }

  const close = db.transaction(() => {
    const row = read();

    if (row.phase === "closed") return undefined;
    db.prepare("UPDATE sessions SET phase='closed', grant=NULL WHERE id=?").run(
      Option.getOrUndefined(sessionId),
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

    const encoded = encode({ dpopJwk: value.dpopJwk, tokenSet });

    if (Result.isFailure(encoded)) throw new SessionError({ stage: "storage" });
    const version = current?.version ?? 0;

    const saved = db
      .prepare(`UPDATE sessions SET phase='ready', version=version+1, grant=?
      WHERE id=? AND version=? AND phase=?`)
      .run(
        encoded.success,
        Option.getOrUndefined(sessionId),
        version,
        current ? "rotating" : "exchange",
      );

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

    if (Option.isNone(sessionId)) return;
    const row = read();

    if (
      request.headers.has("authorization") &&
      (row.phase !== "ready" ||
        new URL(request.url).origin !== new URL(row.audience).origin)
    )
      throw new SessionError({ stage: "closed" });

    // Claim the refresh before the first token POST. Only this owner's SDK
    // nonce retry can reuse that claim while the SDK holds its per-DID lock.
    if (request.url !== row.endpoint || row.phase === "exchange") return;

    if (
      row.phase === "rotating" &&
      Option.getOrUndefined(rotation)?.version === row.version
    )
      return;

    const claim = db
      .prepare(`UPDATE sessions SET phase='rotating'
      WHERE id=? AND phase='ready' AND version=?`)
      .run(sessionId.value, row.version);

    if (claim.changes !== 1) throw new SessionError({ stage: "closed" });
    rotation = Option.some({
      version: row.version,
      done: Promise.withResolvers<NodeSavedSession>(),
    });
  }

  const { wire } = options;

  const safeFetch: Fetch = (input, init) => {
    const request = new Request(input, { ...init, redirect: "error" });
    guard(request);

    return wire(request, { redirect: "error" }).then((response) => {
      if (
        response.redirected ||
        (response.status >= 300 && response.status < 400) ||
        (request.headers.has("dpop") && !response.headers.get("DPoP-Nonce"))
      ) {
        void response.body?.cancel().catch(() => undefined);
        throw new SessionError({ stage: "storage" });
      }

      return response;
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

  const beginLogin = Effect.fn("OAuth.beginLogin")(function* (
    account: string,
    binding: string,
  ) {
    if (Option.isSome(login) || Option.isSome(sessionId) || !binding)
      return yield* new SessionError({ stage: "login" });

    const { identityInfo, metadata, pds } = yield* call("login", () =>
      client.oauthResolver.resolveFromIdentity(account),
    );

    const url = yield* call("login", () => client.authorize(identityInfo.did));

    if (
      url.origin !== options.origin ||
      metadata.issuer !== options.origin ||
      pds.origin !== options.origin
    )
      return yield* new SessionError({ stage: "login" });
    login = Option.some({
      did: identityInfo.did,
      issuer: metadata.issuer,
      audience: pds.href,
      endpoint: metadata.token_endpoint,
      binding,
      expires: (yield* Clock.currentTimeMillis) + 300000,
    });

    return url;
  });

  const completeLogin = Effect.fn("OAuth.completeLogin")(function* (
    params: URLSearchParams,
    binding: string,
  ) {
    const attempt = Option.getOrUndefined(login);
    const state = params.get("state");

    if (
      !attempt ||
      attempt.binding !== binding ||
      !state ||
      pending.get(state)?.iss !== attempt.issuer ||
      params.get("iss") !== attempt.issuer ||
      params.has("error") ||
      !params.get("code") ||
      params.getAll("state").length !== 1 ||
      params.getAll("code").length !== 1 ||
      params.getAll("iss").length !== 1 ||
      (yield* Clock.currentTimeMillis) >= attempt.expires
    )
      return yield* new SessionError({ stage: "callback" });

    login = Option.none();
    const id = yield* call("callback", () => client.runtime.generateNonce());
    sessionId = Option.some(id);
    yield* Effect.try({
      try: () =>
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
      catch: () => new SessionError({ stage: "storage" }),
    });
    yield* call("callback", () => client.callback(params));

    return id;
  });

  const restore = Effect.fn("OAuth.restore")(function* (id: string) {
    if (Option.isSome(sessionId) && sessionId.value !== id)
      return yield* new SessionError({ stage: "restore" });
    sessionId = Option.some(id);

    const row = yield* Effect.try({
      try: read,
      catch: () => new SessionError({ stage: "storage" }),
    });

    if (row.phase !== "ready")
      return yield* new SessionError({ stage: "closed" });
    const session = yield* call("restore", () => client.restore(row.did));

    return yield* XrpcClient.fromOAuthSession(session);
  });

  const signOut = Effect.fn("OAuth.signOut")(function* (id: string) {
    if (Option.isSome(sessionId) && sessionId.value !== id)
      return yield* new SessionError({ stage: "closed" });
    sessionId = Option.some(id);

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
      catch: () => new SessionError({ stage: "storage" }),
    });

    if (!row) return "already-closed" as const;

    const cleanup = Effect.gen(function* () {
      const current = Option.getOrUndefined(rotation);

      if (row.phase === "rotating" && !current) return "unconfirmed" as const;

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

  return {
    beginLogin,
    completeLogin,
    restore,
    signOut,
    [Symbol.asyncDispose]: () =>
      client[Symbol.asyncDispose]().finally(() => db.close()),
  };
}
