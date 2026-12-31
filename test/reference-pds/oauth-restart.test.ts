// A fresh Node process has no in-memory key, pending refresh or nonce cache.
import assert from "node:assert/strict";
import { createSafeFetch } from "@atproto-labs/fetch-node";
import Database from "better-sqlite3";
import { Effect, Predicate, Schema } from "effect";
import { Syntax, Xrpc } from "effect-atproto";
import { Sessions, SessionId } from "effect-atproto/oauth";
import { layer } from "./oauth.ts";

const [, , file, origin, plcUrl, expected] = process.argv;

assert.ok(file && origin && plcUrl && expected);

const db = new Database(file, { readonly: true });

const row = db
  .prepare<[], { id: string; did: string; phase: string }>(
    "SELECT id,did,phase FROM sessions",
  )
  .get();

db.close();

assert.ok(row);

assert.equal(row.phase, expected);

await using http = createSafeFetch({
  ssrfProtection: false,
  allowCustomPort: true,
  allowHttp: true,
});

let sends = 0;

const sessions = layer({
  file,
  origin,
  plcUrl,
  wire: (input, init) => {
    sends++;

    return http(input, init);
  },
});

await Effect.runPromise(
  Effect.gen(function* () {
    const oauth = yield* Sessions;
    const id = SessionId.make(row.id);

    if (expected !== "ready") {
      const error = yield* Effect.flip(oauth.restore(id));
      assert.ok(
        Predicate.isTagged(error, "OAuthRestoreError") &&
          error.reason === (expected === "closed" ? "closed" : "reauthorize"),
      );
      assert.equal(sends, 0);

      return;
    }

    const account = yield* oauth.restore(id);

    const session = Xrpc.query("com.atproto.server.getSession", {
      output: Xrpc.json(Schema.Struct({ did: Syntax.Did })),
    });

    assert.equal((yield* account.client.query(session, {})).did, row.did);
  }).pipe(Effect.provide(sessions)),
);
