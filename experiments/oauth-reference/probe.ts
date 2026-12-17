/* oxlint-disable effecttsgo/node-builtin-import, effecttsgo/async-function, effecttsgo/global-fetch, effecttsgo/global-date, effecttsgo/process-env -- The standalone Node runner drives Playwright and instruments the reference client's Fetch boundary, with a client-only expiry clock. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  atprotoOAuthTokenResponseSchema,
  type AtprotoOAuthTokenResponse,
  type Fetch,
} from "@atproto/oauth-client";
import {
  Array as Arr,
  Effect,
  Fiber,
  Option,
  Result,
  String as Str,
} from "effect";
import { chromium } from "playwright-core";
import {
  createOAuth,
  getCurrentAccount,
  getSession,
  OAuthFailure,
  xrpc,
} from "./adapter.ts";
import { startReferencePds } from "./reference-pds.ts";
import { openStore, type Credentials, type Store } from "./store.ts";

type Fixture = Awaited<ReturnType<typeof startReferencePds>>;
type Case = "committed" | "late-response" | "cleanup-deadline";

const report = (message: string) => process.stdout.write(message + "\n");

async function browserLogin(url: URL, fixture: Fixture) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    const allowed = new Set([
      fixture.origin,
      Str.replace(fixture.origin, "localhost", "127.0.0.1"),
    ]);
    await page.route("**/*", (route) =>
      allowed.has(new URL(route.request().url()).origin)
        ? route.continue()
        : route.abort(),
    );
    await page.goto(url.href);
    const password = page.locator('input[type="password"]');
    await password.fill(fixture.password);
    await page
      .getByRole("button", { name: /^(sign in|log in|continue|next)$/i })
      .click();
    await page
      .getByRole("button", { name: /^(allow|authorize|accept|continue)$/i })
      .click();
    await page.waitForURL((next) => next.pathname === "/probe/callback");
    return new URL(page.url()).searchParams;
  } finally {
    await browser.close();
  }
}

function makeWire(fixture: Fixture, beforeRevoke: () => void) {
  const counts = {
    exchange: 0,
    refresh: 0,
    refreshRequests: 0,
    resourceReads: 0,
    revoke: 0,
    revokeRequests: 0,
    nonce: 0,
    issuerChallenges: 0,
    resourceChallenges: 0,
  };
  const issuerRefreshed = Promise.withResolvers<AtprotoOAuthTokenResponse>();
  const deliverRefresh = Promise.withResolvers<void>();
  let latest: AtprotoOAuthTokenResponse | undefined;
  const origins = new Set([fixture.origin, fixture.plcUrl]);
  const wire: Fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.ok(origins.has(url.origin), "Expected a loopback fixture origin");
    const grant =
      url.pathname === "/oauth/token"
        ? new URLSearchParams(await request.clone().text()).get("grant_type")
        : null;
    if (grant === "refresh_token") counts.refreshRequests++;
    if (
      url.pathname === getSession.path ||
      url.pathname === getCurrentAccount.path
    ) {
      counts.resourceReads++;
    }
    if (url.pathname === "/oauth/revoke") {
      counts.revokeRequests++;
      beforeRevoke();
      const form = new URLSearchParams(await request.clone().text());
      assert.ok(
        latest?.refresh_token,
        "Issuer returned a replacement refresh token",
      );
      assert.ok(
        form.get("token") === latest.refresh_token,
        "Cleanup submitted the rotated refresh token",
      );
      assert.equal(form.get("token_type_hint"), "refresh_token");
    }
    const response = await fetch(request, {
      redirect: "manual",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(4_000)]),
    });
    if (request.headers.has("dpop")) {
      if (!response.headers.has("dpop-nonce")) {
        await response.body?.cancel();
        throw new Error("Missing DPoP-Nonce");
      }
      counts.nonce++;
      if (response.status === 400 || response.status === 401) {
        const payload = await response
          .clone()
          .json()
          .catch(() => null);
        const challenged = payload?.error === "use_dpop_nonce";
        counts.issuerChallenges += Number(
          challenged && response.status === 400,
        );
        counts.resourceChallenges += Number(
          challenged && response.status === 401,
        );
      }
    }
    if (response.ok && grant === "authorization_code") counts.exchange++;
    if (response.ok && grant === "refresh_token") {
      counts.refresh++;
      latest = atprotoOAuthTokenResponseSchema.parse(
        await response.clone().json(),
      );
      issuerRefreshed.resolve(latest);
      await deliverRefresh.promise;
    }
    if (response.ok && url.pathname === "/oauth/revoke") counts.revoke++;
    return response;
  };
  return {
    wire,
    counts,
    issuerRefreshed: issuerRefreshed.promise,
    deliverRefresh: deliverRefresh.resolve,
  };
}

const checkSignOutRace = Effect.fn(function* (
  mode: "late-response" | "cleanup-deadline",
  oauth: ReturnType<typeof createOAuth>,
  store: Store,
  id: string,
  original: Credentials,
  { counts, issuerRefreshed, deliverRefresh }: ReturnType<typeof makeWire>,
  expireAccessToken: () => void,
) {
  const session = yield* oauth.XrpcSession.restore(id);
  const account = oauth.XrpcSession.client(xrpc, session);
  const before = yield* account.query(getSession);
  assert.equal(before.did, original.tokens.sub);
  expireAccessToken();
  const waiting = yield* Effect.forkChild(
    Effect.result(account.query(getSession)),
  );
  const latest = yield* Effect.promise(() => issuerRefreshed).pipe(
    Effect.timeout("6 seconds"),
  );
  assert.equal(store.read(id)?.status, "refreshing");

  const signOut = yield* Effect.forkChild(oauth.signOut(id), {
    startImmediately: true,
  });
  const tombstone = { status: "closed", generation: 0, credentials: null };
  assert.deepEqual(store.read(id), tombstone);
  const reads = counts.resourceReads;
  assert.ok(Result.isFailure(yield* Effect.result(account.query(getSession))));
  assert.equal(counts.revokeRequests, 0);

  const withinBudget = mode === "late-response";
  if (withinBudget) deliverRefresh();
  const closed = yield* Fiber.join(signOut).pipe(Effect.timeout("6 seconds"));
  assert.equal(
    closed.issuerRevocation,
    withinBudget ? "confirmed" : "unconfirmed",
  );
  deliverRefresh();
  assert.ok(Result.isFailure(yield* Fiber.join(waiting)));
  assert.equal(
    counts.resourceReads,
    reads,
    "Neither waiting nor new reads reach the PDS after closure",
  );
  assert.equal(counts.refreshRequests, 1);
  assert.equal(counts.revokeRequests, withinBudget ? 1 : 0);
  assert.deepEqual(store.read(id), tombstone);

  // Use the wire's copy only to check the issuer's state independently of the closed session.
  const agent = yield* oauth.agentFromSaved(original.tokens.iss, original);
  const response = yield* Effect.promise(() =>
    agent.readResource(
      original.tokens.aud,
      getCurrentAccount.path,
      latest.access_token,
    ),
  );
  if (withinBudget) {
    assert.equal(response.status, 401);
    assert.equal(
      (yield* Effect.promise(() => response.json())).error,
      "invalid_token",
    );
    report(
      "PASS sign-out revoked the late replacement within the cleanup budget, local session stayed closed",
    );
  } else {
    assert.equal(response.status, 200);
    assert.equal(
      (yield* Effect.promise(() => response.json())).did,
      original.tokens.sub,
    );
    report(
      "PASS past the cleanup deadline the late token still worked on the PDS, local session stayed closed",
    );
  }
});

async function run(mode: Case) {
  const fixture = await startReferencePds();
  const path = join(fixture.directory, "effect-sessions.sqlite");
  let store = openStore(path);
  let id: string | undefined;
  const network = makeWire(fixture, () => {
    assert.ok(id);
    assert.equal(
      store.read(id)?.status,
      "closed",
      "Issuer cleanup follows durable local closure",
    );
  });
  const { wire, counts, issuerRefreshed, deliverRefresh } = network;
  let forcedNow: number | undefined;
  const makeOAuth = () =>
    createOAuth({
      fixtureOrigin: fixture.origin,
      plcUrl: fixture.plcUrl,
      store,
      wire,
      now: () => forcedNow ?? Date.now(),
      cleanupBudgetMs: mode === "cleanup-deadline" ? 250 : 5_000,
    });

  try {
    const login = makeOAuth();
    const binding = randomUUID();
    const continuation = { screen: "compose" };
    const { authorizationUrl } = await Effect.runPromise(
      login.beginLogin({
        account: fixture.account.did,
        scopes: "atproto",
        binding,
        continuation,
      }),
    );
    const params = await browserLogin(authorizationUrl, fixture);
    assert.ok(params.has("code"), "Issuer returned an authorization code");
    const invalidBinding = await Effect.runPromise(
      Effect.result(login.completeLogin(params, { binding: "wrong" })),
    );
    assert.ok(Result.isFailure(invalidBinding));
    const receipt = await Effect.runPromise(
      login.completeLogin(params, { binding }),
    );
    assert.equal(receipt.account.did, fixture.account.did);
    assert.deepEqual(receipt.continuation, continuation);
    const duplicate = await Effect.runPromise(
      Effect.result(login.completeLogin(params, { binding })),
    );
    assert.ok(Result.isFailure(duplicate));
    assert.equal(counts.exchange, 1);
    report(
      "PASS browser sign-in and consent, bound callback, one exchange and saved SessionId",
    );

    const sessionId = receipt.sessionId;
    id = sessionId;
    const initial = store.read(sessionId);
    assert.ok(initial?.credentials);
    const original = initial.credentials;
    assert.ok(original.tokens.expires_at);
    assert.ok(original.tokens.refresh_token);
    store.close();
    store = openStore(path);
    const restored = makeOAuth();

    if (mode === "committed")
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const session = yield* restored.XrpcSession.restore(sessionId);
            const account = restored.XrpcSession.client(xrpc, session);
            const stock = yield* account.query(getSession);
            const effect = yield* account.query(getCurrentAccount);
            assert.deepEqual(stock, fixture.account);
            assert.deepEqual(effect, receipt.account);
            report(
              "PASS reopened store, authenticated reference XRPC and OAuthVerifier-backed Effect handler",
            );

            forcedNow = Date.parse(original.tokens.expires_at ?? "") + 1;
            const initiator = yield* Effect.forkChild(
              account.query(getSession),
            );
            yield* Effect.promise(() => issuerRefreshed).pipe(
              Effect.timeout("6 seconds"),
            );
            assert.equal(store.read(sessionId)?.status, "refreshing");
            yield* Fiber.interrupt(initiator);
            const waiting = yield* Effect.forkChild(
              Effect.all(
                [account.query(getSession), account.query(getCurrentAccount)],
                { concurrency: 2 },
              ),
              { startImmediately: true },
            );
            deliverRefresh();
            const reads = yield* Fiber.join(waiting);
            assert.deepEqual(reads, [fixture.account, receipt.account]);
            assert.equal(counts.refresh, 1);
            assert.equal(counts.refreshRequests, 1);
            const rotated = store.read(sessionId);
            assert.equal(rotated?.generation, 1);
            assert.ok(rotated.credentials);
            const latest = rotated.credentials;
            assert.ok(latest.tokens.refresh_token);
            assert.ok(
              latest.tokens.refresh_token !== original.tokens.refresh_token,
              "Issuer rotated the refresh token",
            );
            assert.ok(
              latest.tokens.access_token !== original.tokens.access_token,
              "Issuer replaced the access token",
            );
            report(
              "PASS one real refresh survived interruption of its initiating read, both waiting reads succeeded",
            );

            const signedOut = yield* restored.signOut(sessionId);
            assert.equal(signedOut.issuerRevocation, "confirmed");
            assert.equal(counts.revoke, 1);
            assert.deepEqual(store.read(sessionId), {
              status: "closed",
              generation: 1,
              credentials: null,
            });
            assert.ok(
              Result.isFailure(yield* Effect.result(account.query(getSession))),
            );

            const agent = yield* restored.agentFromSaved(
              latest.tokens.iss,
              latest,
            );
            const revoked = yield* Effect.promise(() =>
              agent.readResource(
                latest.tokens.aud,
                getCurrentAccount.path,
                latest.tokens.access_token,
              ),
            );
            assert.equal(revoked.status, 401);
            assert.equal(
              (yield* Effect.promise(() => revoked.json())).error,
              "invalid_token",
            );
            report(
              "PASS local sign-out, one issuer revocation, Effect verifier rejected the revoked access token",
            );
          }),
        ),
      );
    else {
      await Effect.runPromise(
        Effect.scoped(
          checkSignOutRace(
            mode,
            restored,
            store,
            sessionId,
            original,
            network,
            () => {
              forcedNow = Date.parse(original.tokens.expires_at ?? "") + 1;
            },
          ),
        ),
      );
    }

    const revokeRequests = counts.revokeRequests;
    store.close();
    store = openStore(path);
    const reopened = makeOAuth();
    const rejected = await Effect.runPromise(
      Effect.scoped(Effect.result(reopened.XrpcSession.restore(sessionId))),
    );
    assert.ok(Result.isFailure(rejected));
    assert.deepEqual(await Effect.runPromise(reopened.signOut(sessionId)), {
      issuerRevocation: "skipped",
    });
    assert.equal(counts.revokeRequests, revokeRequests);
    report("PASS durable sign-out after reopening, no new revocation attempt");
    assert.ok(counts.issuerChallenges >= 1);
    assert.ok(counts.resourceChallenges >= 1);
    report(
      `DPoP: ${counts.issuerChallenges} issuer challenge, ${counts.resourceChallenges} resource challenge, ${counts.nonce} responses carried the nonce header`,
    );
  } finally {
    deliverRefresh();
    store.close();
    await fixture.close();
  }
}

try {
  for (const mode of [
    "committed",
    "late-response",
    "cleanup-deadline",
  ] as const) {
    report(`Case: ${mode}`);
    await run(mode);
  }
} catch (error) {
  if (error instanceof OAuthFailure) {
    process.stderr.write(`${error.stage}: ${error.reason}\n`);
  } else if (error instanceof assert.AssertionError) {
    const location = Arr.findFirst(Str.split(error.stack ?? "", "\n"), (line) =>
      Str.includes(line, "/probe.ts:"),
    );
    process.stderr.write(
      `Probe assertion failed at ${Option.getOrElse(location, () => "an assertion in the probe")}\n`,
    );
  } else {
    const message =
      error instanceof Error
        ? Str.split(error.message, "\n")[0]
        : "OAuth spike failed";
    process.stderr.write(message + "\n");
  }
  process.exitCode = 1;
}
