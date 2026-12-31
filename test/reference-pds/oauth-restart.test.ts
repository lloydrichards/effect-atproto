// A fresh Node process has no in-memory key, pending refresh or nonce cache.
import assert from "node:assert/strict";
import { createSafeFetch } from "@atproto-labs/fetch-node";
import Database from "better-sqlite3";
import { Effect, Schema } from "effect";
import { Syntax, Xrpc } from "../../packages/core/dist/index.js";
import { openOAuth } from "./oauth.ts";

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

await using oauth = openOAuth({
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
    if (expected !== "ready") {
      const error = yield* Effect.flip(oauth.restore(row.id));
      assert.equal(error._tag, "SessionError");
      assert.equal(sends, 0);

      return;
    }

    const account = yield* oauth.restore(row.id);

    const session = Xrpc.query("com.atproto.server.getSession", {
      output: Xrpc.json(Schema.Struct({ did: Syntax.Did })),
    });

    assert.equal((yield* account.client.query(session, {})).did, row.did);
  }),
);
