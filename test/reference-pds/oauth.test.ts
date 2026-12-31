// https://atproto.com/specs/oauth — exercise the installed issuer and SDK together.
import assert from "node:assert/strict";
import { createSafeFetch } from "@atproto-labs/fetch-node";
import {
  atprotoOAuthTokenResponseSchema,
  type Fetch,
} from "@atproto/oauth-client";
import { NodeServices } from "@effect/platform-node";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import Database from "better-sqlite3";
import { chromium, type Browser } from "playwright-core";
import { Cause, Console, Effect, Exit, Fiber, Schema } from "effect";
import { Syntax, Xrpc } from "../../packages/core/dist/index.js";
import { startReferencePds } from "./reference-pds.ts";
import { callbackFor, openOAuth, SessionError } from "./oauth.ts";

const getSession = Xrpc.query("com.atproto.server.getSession", {
  output: Xrpc.json(Schema.Struct({ did: Syntax.Did, handle: Syntax.Handle })),
});

const host = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({
    try: run,
    catch: () => "OAuth fixture operation failed",
  });

type Fixture = Awaited<ReturnType<typeof startReferencePds>>;

const authorize = Effect.fn("Browser.authorize")(function* (
  browser: Browser,
  fixture: Fixture,
  url: URL,
  callback: URL,
) {
  const page = yield* Effect.acquireRelease(
    host(() => browser.newPage()),
    (opened) => host(() => opened.close()).pipe(Effect.orDie),
  );

  page.setDefaultTimeout(10000);
  yield* host(() =>
    page.route("**/*", (route) => {
      const target = new URL(route.request().url());

      if (
        target.origin === callback.origin &&
        target.pathname === callback.pathname
      )
        return route.fulfill({ body: "Signed in" });

      return target.origin === fixture.origin
        ? route.continue()
        : route.abort();
    }),
  );
  yield* host(() => page.goto(url.href));
  yield* host(() =>
    page.locator('input[type="password"]').fill(fixture.password),
  );
  yield* host(() =>
    page
      .getByRole("button", { name: /^(sign in|log in|continue|next)$/i })
      .click(),
  );
  yield* host(() =>
    page
      .getByRole("button", { name: /^(allow|authorize|accept|continue)$/i })
      .click(),
  );
  yield* host(() =>
    page.waitForURL(
      (next) =>
        next.origin === callback.origin && next.pathname === callback.pathname,
    ),
  );

  return new URL(page.url()).searchParams;
}, Effect.scoped);

const database = (file: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new Database(file)),
    (connection) => Effect.sync(() => connection.close()),
  );

function loseResponse(response: Response) {
  return (
    response.body?.cancel().then(() => Response.error()) ?? Response.error()
  );
}

const fixture = await startReferencePds();

try {
  const { account, origin, plcUrl } = fixture;
  const callback = callbackFor(origin);
  const origins = new Set([origin, plcUrl]);

  await using http = createSafeFetch({
    ssrfProtection: false,
    allowCustomPort: true,
    allowHttp: true,
  });

  await using browser = await chromium.launch();

  const run = Effect.fn("OAuth.probe")(function* (
    mode: "shared" | "late" | "timeout" | "lost-refresh" | "lost-revocation",
  ) {
    const file = fixture.directory + "/" + mode + ".sqlite";
    const hold = Promise.withResolvers<boolean>();
    const rotating = Promise.withResolvers<boolean>();
    const closed = Promise.withResolvers<boolean>();

    const counts = {
      sends: 0,
      exchanges: 0,
      refreshes: 0,
      revokes: 0,
      reads: 0,
      attempts: 0,
      saves: 0,
    };

    let latest = "";
    let previous = "";

    const wire: Fetch = (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      counts.sends++;
      assert.ok(origins.has(url.origin));
      assert.equal(request.redirect, "error");

      if (url.pathname === "/xrpc/com.atproto.server.getSession") {
        assert.equal(url.origin, origin);
        counts.attempts++;
      }

      if (url.pathname === "/oauth/revoke") {
        return request
          .clone()
          .text()
          .then((body) => {
            assert.ok(
              latest && new URLSearchParams(body).get("token") === latest,
              "revoke the latest refresh token",
            );

            return http(request, { redirect: "error" });
          })
          .then((response) => {
            if (response.ok) {
              counts.revokes++;

              if (mode === "lost-revocation") return loseResponse(response);
            }

            return response;
          });
      }

      return http(request, { redirect: "error" }).then((response) => {
        if (
          url.pathname === "/xrpc/com.atproto.server.getSession" &&
          response.ok
        )
          counts.reads++;

        if (url.pathname !== "/oauth/token" || !response.ok) return response;

        return response
          .clone()
          .json()
          .then((raw) => {
            const body = atprotoOAuthTokenResponseSchema.parse(raw);
            assert.ok(body.refresh_token);
            previous = latest;
            latest = body.refresh_token;

            if (!previous) {
              counts.exchanges++;

              return response;
            }

            counts.refreshes++;
            rotating.resolve(true);

            return hold.promise.then(() => {
              if (mode === "lost-refresh") return loseResponse(response);

              return response;
            });
          });
      });
    };

    const options = {
      file,
      origin,
      plcUrl,
      wire,
      cleanupMs: mode === "timeout" ? 30 : 5000,
      acknowledge: (operation: "save" | "close") => {
        if (operation === "close") closed.resolve(true);
        else counts.saves++;

        return false;
      },
    };

    const open = (path: string) =>
      Effect.acquireRelease(
        Effect.sync(() => openOAuth({ ...options, file: path })),
        (oauth) => host(() => oauth[Symbol.asyncDispose]()).pipe(Effect.orDie),
      );

    const owner = open(file);

    const id = yield* Effect.gen(function* () {
      const oauth = yield* owner;
      const url = yield* oauth.beginLogin(account.handle, "browser-1");
      const params = yield* authorize(browser, fixture, url, callback);
      const duplicate = new URLSearchParams(params);
      duplicate.append("state", "replayed");
      yield* Effect.flip(oauth.completeLogin(duplicate, "browser-1"));
      yield* Effect.flip(oauth.completeLogin(params, "browser-2"));
      const wrongIssuer = new URLSearchParams(params);
      wrongIssuer.set("iss", "https://other.example.com");
      yield* Effect.flip(oauth.completeLogin(wrongIssuer, "browser-1"));
      const receipt = yield* oauth.completeLogin(params, "browser-1");
      yield* Effect.flip(oauth.completeLogin(params, "browser-1"));
      assert.equal(counts.exchanges, 1);

      return receipt;
    }).pipe(Effect.scoped);

    if (mode === "shared") {
      const audit = yield* database(file);

      // The official client can delete an invalid session. Isolate each bad row.
      const sends = counts.sends;

      const changes = [
        ["sub", "did:web:other.example.com"],
        ["iss", "https://other.example.com"],
        ["aud", "https://other.example.com"],
        ["scope", "not-atproto"],
      ] as const;

      yield* Effect.forEach(changes, ([field, replacement]) =>
        Effect.gen(function* () {
          const copy = file + "." + field;
          yield* host(() => audit.backup(copy));

          const modified = yield* database(copy);

          modified
            .prepare(
              "UPDATE sessions SET grant=json_set(grant, ?, ?) WHERE id=?",
            )
            .run("$.tokenSet." + field, replacement, id);
          const check = yield* open(copy);
          const error = yield* Effect.flip(check.restore(id));
          assert.ok(Schema.is(Schema.instanceOf(SessionError))(error));
          assert.equal(error.stage, "restore");
          assert.equal(counts.sends, sends);
        }).pipe(Effect.scoped),
      );
    }

    yield* Effect.gen(function* () {
      const oauth = yield* owner;
      const bound = yield* oauth.restore(id);
      assert.equal(bound.did, account.did);
      assert.equal(new URL(bound.origin).origin, origin);
      assert.equal(bound.scope, "atproto");
      const read = bound.client.query(getSession, {});
      assert.deepEqual(yield* read, account);

      const db = yield* database(file);

      db.prepare(
        "UPDATE sessions SET grant=json_set(grant,'$.tokenSet.expires_at','2000-01-01T00:00:00Z') WHERE id=?",
      ).run(id);

      const before = counts.attempts;
      const first = yield* Effect.forkChild(read);
      yield* host(() => rotating.promise);
      assert.ok(
        previous && latest !== previous,
        "The issuer rotated the refresh token",
      );
      assert.equal(counts.refreshes, 1);
      const second = yield* Effect.forkChild(read, { startImmediately: true });
      yield* Fiber.interrupt(first);
      const exit = yield* Fiber.await(first);
      assert.ok(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause));

      if (mode === "lost-refresh") {
        hold.resolve(true);
        yield* Effect.flip(Fiber.join(second));
        assert.deepEqual(
          db.prepare("SELECT phase FROM sessions WHERE id=?").get(id),
          { phase: "rotating" },
        );
        assert.equal(counts.attempts, before);

        return;
      }

      if (mode === "shared" || mode === "lost-revocation") {
        const third = yield* Effect.forkChild(read, { startImmediately: true });
        hold.resolve(true);
        assert.deepEqual(yield* Fiber.join(second), account);
        assert.deepEqual(yield* Fiber.join(third), account);
        assert.equal(counts.saves, 2);
        assert.equal(counts.reads, 3);

        return;
      }

      const logout = yield* Effect.forkChild(oauth.signOut(id));
      yield* host(() => closed.promise);
      assert.deepEqual(
        db.prepare("SELECT phase, grant FROM sessions WHERE id=?").get(id),
        { phase: "closed", grant: null },
      );

      if (mode === "late") hold.resolve(true);
      assert.equal(
        yield* Fiber.join(logout),
        mode === "late" ? "acknowledged" : "unconfirmed",
      );
      hold.resolve(true);
      yield* Effect.flip(Fiber.join(second));
      yield* Effect.flip(read);
      assert.equal(counts.attempts, before);
      assert.equal(counts.reads, 1);
      assert.equal(counts.saves, 1);
    }).pipe(
      Effect.scoped,
      Effect.ensuring(Effect.sync(() => hold.resolve(true))),
    );

    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const restart = (phase: string) =>
      spawner.exitCode(
        ChildProcess.make(
          process.execPath,
          [
            "--experimental-strip-types",
            new URL("./oauth-restart.test.ts", import.meta.url).pathname,
            file,
            origin,
            plcUrl,
            phase,
          ],
          { stderr: "inherit", forceKillAfter: "2 seconds" },
        ),
      );

    if (mode === "shared") assert.equal(yield* restart("ready"), 0);

    if (mode === "lost-refresh") assert.equal(yield* restart("rotating"), 0);

    const reopened = yield* owner;

    if (mode === "shared" || mode === "lost-revocation") {
      const bound = yield* reopened.restore(id);
      assert.deepEqual(yield* bound.client.query(getSession, {}), account);
      assert.equal(
        yield* reopened.signOut(id),
        mode === "shared" ? "acknowledged" : "unconfirmed",
      );
    } else if (mode === "lost-refresh") {
      yield* Effect.flip(reopened.restore(id));
      assert.equal(yield* reopened.signOut(id), "unconfirmed");
    }

    yield* Effect.flip(reopened.restore(id));
    assert.equal(yield* reopened.signOut(id), "already-closed");
    assert.equal(counts.refreshes, 1);
    assert.equal(
      counts.revokes,
      mode === "timeout" || mode === "lost-refresh" ? 0 : 1,
    );
    assert.equal(yield* restart("closed"), 0);
    yield* Console.log("Stock OAuth passed", mode);
  }, Effect.scoped);

  await Effect.runPromise(
    Effect.forEach(
      ["shared", "late", "timeout", "lost-refresh", "lost-revocation"] as const,
      (mode) => run(mode).pipe(Effect.timeout("25 seconds")),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
} finally {
  await fixture.close();
}
