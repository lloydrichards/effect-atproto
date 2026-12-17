/* oxlint-disable effecttsgo/async-function -- The reference agent and its fetch hook use Promise callbacks. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Generate opaque local claims synchronously with the fixture's SQLite store.
import { randomUUID } from "node:crypto";
import {
  buildAtprotoLoopbackClientMetadata,
  OAuthServerAgent,
  requestLocalLock,
  type Fetch,
  type Key,
  type OAuthAuthorizationServerMetadata,
  type TokenSet,
} from "@atproto/oauth-client";
import { NodeOAuthClient } from "@atproto/oauth-client-node";
import { JoseKey } from "@atproto/jwk-jose";
import {
  Array as Arr,
  Data,
  Effect,
  Exit,
  Fiber,
  Schema,
  Semaphore,
  String as Str,
} from "effect";
import { Account, AccountIdentity } from "./reference-pds.ts";
import type { Credentials, Store } from "./store.ts";

export class OAuthFailure extends Data.TaggedError("OAuthFailure")<{
  stage: string;
  reason: string;
}> {}

const failure = (stage: string, reason: string) =>
  new OAuthFailure({ stage, reason });
const protocol = <A>(stage: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      failure(stage, cause instanceof Error ? cause.name : "unexpected"),
  });
const storage = <A>(stage: string, run: () => A) =>
  Effect.try({ try: run, catch: () => failure(stage, "store failure") });

export class ReferenceAgent extends OAuthServerAgent {
  async readResource(pds: string, path: string, accessToken: string) {
    const url = new URL(path, pds);
    if (url.origin !== new URL(pds).origin)
      throw new Error("Resource origin differs from the verified PDS");
    const send = () =>
      this.dpopFetch(url, {
        headers: { Authorization: `DPoP ${accessToken}` },
        redirect: "manual",
      });
    const response = await send();
    const challenge = response.headers.get("WWW-Authenticate");
    if (
      response.status === 401 &&
      challenge &&
      Str.startsWith(challenge, "DPoP") &&
      Str.includes(challenge, 'error="use_dpop_nonce"')
    ) {
      // The issuer-mode helper saves this nonce. A fresh GET can safely use it once.
      await response.body?.cancel();
      return send();
    }
    return response;
  }
}

type Options = {
  fixtureOrigin: string;
  plcUrl: string;
  wire: Fetch;
  store: Store;
  now: () => number;
  cleanupBudgetMs?: number;
};

type RefreshOutcome =
  | { readonly _tag: "Committed" }
  | { readonly _tag: "Closed"; readonly credentials: Credentials };

export const getSession = {
  path: "/xrpc/com.atproto.server.getSession",
  output: Account,
};
export const getCurrentAccount = {
  path: "/probe/current-account",
  output: AccountIdentity,
};

type Query<Output> = { path: string; output: Output };
type Send = (origin: string, path: string) => Promise<Response>;
type Target = { origin: string; send: Send };

export const xrpc = {
  query: Effect.fn(function* <Output extends Schema.ConstraintDecoder<unknown>>(
    descriptor: Query<Output>,
    { origin, send }: Target,
  ) {
    const response = yield* protocol("resource GET", () =>
      send(origin, descriptor.path),
    );
    if (!response.ok) {
      yield* protocol("dispose resource response", async () => {
        await response.body?.cancel();
      });
      return yield* failure(
        `GET ${descriptor.path}`,
        `HTTP ${response.status}`,
      );
    }
    const body = yield* protocol("read resource response", () =>
      response.json(),
    );
    return yield* Schema.decodeUnknownEffect(descriptor.output)(body);
  }),
};

export function createOAuth({
  fixtureOrigin,
  plcUrl,
  wire,
  store,
  now,
  cleanupBudgetMs = 5_000,
}: Options) {
  const gate = Semaphore.makeUnsafe(1);
  const refreshes = new Map<
    string,
    {
      attempt: string;
      fiber: Fiber.Fiber<RefreshOutcome, OAuthFailure>;
    }
  >();
  const callback = new URL("/probe/callback", fixtureOrigin);
  callback.hostname = "127.0.0.1";
  const clientMetadata = buildAtprotoLoopbackClientMetadata({
    redirect_uris: [callback.href],
    scope: "atproto",
  });
  const redirectUri = clientMetadata.redirect_uris[0];
  const unused = async () => {
    throw new Error("SDK session storage must stay unused");
  };
  const node = new NodeOAuthClient({
    allowHttp: true,
    clientMetadata,
    plcDirectoryUrl: plcUrl,
    fetch: wire,
    requestLock: requestLocalLock,
    responseMode: "query",
    sessionStore: { get: unused, set: unused, del: unused },
    stateStore: { get: unused, set: unused, del: unused },
  });

  const makeAgent = (key: Key, metadata: OAuthAuthorizationServerMetadata) =>
    new ReferenceAgent(
      { method: "none" },
      key,
      metadata,
      node.clientMetadata,
      node.serverFactory.dpopNonceCache,
      node.oauthResolver,
      node.runtime,
      undefined,
      wire,
    );

  const agentFromSaved = (
    issuer: string,
    credentials: Pick<Credentials, "key">,
  ) =>
    protocol("restore agent", async () =>
      makeAgent(
        await JoseKey.fromJWK(credentials.key),
        await node.oauthResolver.getAuthorizationServerMetadata(issuer),
      ),
    );

  const beginLogin = Effect.fn(function* (input: {
    account: string;
    scopes: "atproto";
    binding: string;
    continuation: { screen: string };
  }) {
    const { identityInfo, metadata, pds } = yield* protocol(
      "discover account and issuer",
      () => node.oauthResolver.resolveFromIdentity(input.account),
    );
    const { key, pkce, state } = yield* protocol("prepare login", async () => ({
      key: await node.runtime.generateKey(
        metadata.dpop_signing_alg_values_supported ?? ["ES256"],
      ),
      pkce: await node.runtime.generatePKCE(),
      state: await node.runtime.generateNonce(),
    }));
    if (!key.privateJwk)
      return yield* failure("prepare login", "missing DPoP key");

    const par = yield* protocol("PAR", () =>
      makeAgent(key, metadata).request("pushed_authorization_request", {
        client_id: clientMetadata.client_id,
        redirect_uri: redirectUri,
        response_type: "code",
        response_mode: "query",
        scope: input.scopes,
        state,
        login_hint: identityInfo.did,
        code_challenge: pkce.challenge,
        code_challenge_method: pkce.method,
      }),
    );
    const privateKey = key.privateJwk;
    yield* storage("save pending login", () =>
      store.savePending(state, {
        sessionId: randomUUID(),
        binding: input.binding,
        continuation: input.continuation,
        expiresAt: now() + Math.min(par.expires_in, 300) * 1000,
        did: identityInfo.did,
        pds: pds.origin,
        issuer: metadata.issuer,
        redirectUri,
        verifier: pkce.verifier,
        key: privateKey,
      }),
    );
    const authorizationUrl = new URL(metadata.authorization_endpoint);
    authorizationUrl.searchParams.set("client_id", clientMetadata.client_id);
    authorizationUrl.searchParams.set("request_uri", par.request_uri);
    return { authorizationUrl };
  });

  const completeLogin = Effect.fn(function* (
    params: URLSearchParams,
    { binding }: { binding: string },
  ) {
    const [state] = params.getAll("state");
    const [issuer] = params.getAll("iss");
    const [code] = params.getAll("code");
    if (
      !state ||
      !issuer ||
      !code ||
      params.has("error") ||
      Arr.some(
        ["state", "iss", "code"],
        (name) => params.getAll(name).length !== 1,
      )
    ) {
      return yield* failure("callback", "invalid redirect parameters");
    }
    const pending = yield* storage("claim login", () =>
      store.claimLogin(state, binding, issuer, now()),
    );
    if (!pending)
      return yield* failure("callback", "pending login unavailable");
    const agent = yield* agentFromSaved(issuer, pending);
    const tokens = yield* protocol("exchange code", () =>
      agent.exchangeCode(code, pending.verifier, pending.redirectUri),
    );
    if (!matches(tokens, pending.did, pending.pds, pending.issuer)) {
      return yield* failure("exchange code", "token binding mismatch");
    }
    yield* storage("commit login", () =>
      store.saveSession(state, pending.sessionId, { tokens, key: pending.key }),
    );
    return {
      sessionId: pending.sessionId,
      account: { did: pending.did },
      continuation: pending.continuation,
    };
  });

  const restore = Effect.fn(function* (id: string) {
    const scope = yield* Effect.scope;
    const initial = yield* storage("restore", () => store.read(id));
    if (initial?.status !== "ready" || !initial.credentials) {
      return yield* failure("restore", initial?.status ?? "missing");
    }
    const agent = yield* agentFromSaved(
      initial.credentials.tokens.iss,
      initial.credentials,
    );
    const rotate = (credentials: Credentials, attempt: string) =>
      Effect.gen(function* () {
        const old = credentials.tokens;
        const tokens = yield* protocol("refresh", () => agent.refresh(old));
        if (!matches(tokens, old.sub, old.aud, old.iss)) {
          return yield* failure("refresh", "token binding mismatch");
        }
        const fresh = { key: credentials.key, tokens };
        const committed = yield* storage("commit refresh", () =>
          store.finishRefresh(id, attempt, fresh),
        );
        if (committed) return { _tag: "Committed" } as const;
        const current = yield* storage("check closed session", () =>
          store.read(id),
        );
        if (current?.status === "closed") {
          // Only a sign-out already waiting on this refresh can use these credentials.
          return { _tag: "Closed", credentials: fresh } as const;
        }
        return yield* failure("refresh", "claim no longer active");
      }).pipe(
        Effect.onError(() =>
          storage("block refresh", () => store.blockRefresh(id, attempt)).pipe(
            Effect.orDie,
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (refreshes.get(id)?.attempt === attempt) refreshes.delete(id);
          }),
        ),
      );

    const getCredentials = Effect.fn(function* () {
      const selected = yield* gate.withPermit(
        Effect.gen(function* () {
          const saved = yield* storage("read session", () => store.read(id));
          const running = refreshes.get(id);
          if (saved?.status === "refreshing" && running)
            return { _tag: "Refresh", fiber: running.fiber } as const;
          if (saved?.status !== "ready" || !saved.credentials) {
            return yield* failure("read session", saved?.status ?? "missing");
          }
          const { credentials } = saved;
          if (
            !credentials.tokens.expires_at ||
            now() < Date.parse(credentials.tokens.expires_at)
          ) {
            return { _tag: "Ready", credentials } as const;
          }
          const attempt = randomUUID();
          const claimed = yield* storage("claim refresh", () =>
            store.claimRefresh(id, saved.generation, attempt),
          );
          if (!claimed)
            return yield* failure("refresh", "claim no longer active");
          const fiber = yield* Effect.forkIn(
            rotate(credentials, attempt),
            scope,
          );
          refreshes.set(id, { attempt, fiber });
          return { _tag: "Refresh", fiber } as const;
        }).pipe(Effect.uninterruptible),
      );

      if (selected._tag === "Ready") return selected.credentials;
      yield* Fiber.join(selected.fiber);
      const ready = yield* storage("read rotated session", () =>
        store.read(id),
      );
      if (ready?.status !== "ready" || !ready.credentials) {
        return yield* failure(
          "read rotated session",
          ready?.status ?? "missing",
        );
      }
      return ready.credentials;
    });

    const authenticate = Effect.fn(function* () {
      const { tokens } = yield* getCredentials();
      return {
        origin: tokens.aud,
        send: (origin: string, path: string) => {
          if (new URL(origin).origin !== new URL(tokens.aud).origin) {
            throw new Error("Credentials belong to the verified PDS");
          }
          return agent.readResource(origin, path, tokens.access_token);
        },
      };
    });
    return { authenticate };
  });

  const signOut = Effect.fn(function* (id: string) {
    const { previous, active } = yield* gate.withPermit(
      storage("close local session", () => ({
        previous: store.signOut(id),
        active: refreshes.get(id),
      })),
    );
    if (!previous || previous.status === "closed") {
      return { issuerRevocation: "skipped" } as const;
    }
    const cleanup = Effect.gen(function* () {
      let credentials =
        previous.status === "ready" ? previous.credentials : null;
      if (previous.status === "refreshing" && active) {
        const outcome = yield* Fiber.await(active.fiber);
        if (Exit.isSuccess(outcome) && outcome.value._tag === "Closed") {
          credentials = outcome.value.credentials;
        }
      }
      if (!credentials) return yield* failure("revoke", "latest grant unknown");
      const { tokens } = credentials;
      const agent = yield* agentFromSaved(tokens.iss, credentials);
      yield* protocol("revoke", () =>
        agent.request("revocation", {
          token: tokens.refresh_token ?? tokens.access_token,
          token_type_hint: tokens.refresh_token
            ? "refresh_token"
            : "access_token",
        }),
      );
    }).pipe(Effect.timeout(cleanupBudgetMs));
    return yield* Effect.match(cleanup, {
      onFailure: () => ({ issuerRevocation: "unconfirmed" }) as const,
      onSuccess: () => ({ issuerRevocation: "confirmed" }) as const,
    });
  });

  const client = (
    core: typeof xrpc,
    session: { authenticate: () => Effect.Effect<Target, OAuthFailure> },
  ) => ({
    query: <Output extends Schema.ConstraintDecoder<unknown>>(
      descriptor: Query<Output>,
    ) =>
      Effect.flatMap(session.authenticate(), (target) =>
        core.query(descriptor, target),
      ),
  });

  return {
    beginLogin,
    completeLogin,
    XrpcSession: { restore, client },
    signOut,
    agentFromSaved,
  };
}

function matches(tokens: TokenSet, did: string, pds: string, issuer: string) {
  return (
    tokens.sub === did &&
    new URL(tokens.aud).origin === new URL(pds).origin &&
    tokens.iss === issuer &&
    Str.split(tokens.scope, " ").includes("atproto")
  );
}
