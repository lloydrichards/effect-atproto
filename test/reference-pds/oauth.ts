import {
  buildAtprotoLoopbackClientMetadata,
  type Fetch,
} from "@atproto/oauth-client-node";
import Database from "better-sqlite3";
import {
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { StoreError, type SessionId } from "effect-atproto/oauth";
import * as NodeOAuth from "effect-atproto/oauth/node";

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
  Effect.try({ try: run, catch: () => new StoreError() });

const decode = Schema.decodeUnknownResult(NodeOAuth.Grant);

// Disposable fixture only. A deployed store must protect both payloads at rest.
const sqlite = Effect.fnUntraced(function* (options: Options) {
  const db = yield* Effect.acquireRelease(
    storage(() => new Database(options.file)),
    (database) => Effect.sync(() => database.close()),
  );

  yield* storage(() =>
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, did TEXT NOT NULL, issuer TEXT NOT NULL, audience TEXT NOT NULL,
      client TEXT NOT NULL, endpoint TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
      phase TEXT NOT NULL, grant TEXT);
      CREATE TABLE IF NOT EXISTS attempts (state TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL)`),
  );

  return Context.make(NodeOAuth.Store, {
    saveAttempt: Effect.fn("SQLite.saveAttempt")(
      (state: string, data: Redacted.Redacted, expires: number) =>
        storage(() => {
          db.prepare(
            "DELETE FROM attempts WHERE expires <= unixepoch() * 1000",
          ).run();
          db.prepare("INSERT INTO attempts VALUES(?,?,?)").run(
            state,
            Redacted.value(data),
            expires,
          );
        }),
    ),
    loadAttempt: Effect.fn("SQLite.loadAttempt")((state: string) =>
      storage(() => {
        const row = db
          .prepare<[string], { data: string }>(
            "SELECT data FROM attempts WHERE state=?",
          )
          .get(state);

        return row ? Option.some(Redacted.make(row.data)) : Option.none();
      }),
    ),
    claimAttempt: Effect.fn("SQLite.claimAttempt")((state: string) =>
      storage(
        () =>
          db.prepare("DELETE FROM attempts WHERE state=?").run(state)
            .changes === 1,
      ),
    ),
    create: Effect.fn("SQLite.create")((id: SessionId, row: NodeOAuth.Grant) =>
      storage(() => {
        db.prepare(
          `INSERT INTO sessions (id,did,issuer,audience,client,endpoint,phase) VALUES(?,?,?,?,?,?,?)`,
        ).run(
          id,
          row.did,
          row.issuer,
          row.audience,
          row.client,
          row.endpoint,
          row.phase,
        );
      }),
    ),
    read: Effect.fn("SQLite.read")(function* (id: SessionId) {
      const result = yield* storage(() =>
        db.prepare("SELECT * FROM sessions WHERE id=?").get(id),
      );

      if (!result) return Option.none();

      const grant = decode(result);

      if (Result.isFailure(grant)) return yield* new StoreError();

      return Option.some(grant.success);
    }),
    compareAndSet: Effect.fn("SQLite.compareAndSet")(
      (id: SessionId, previous: NodeOAuth.Grant, next: NodeOAuth.Grant) =>
        storage(() => {
          const result = db
            .prepare(`UPDATE sessions SET phase=?, version=?, grant=?
          WHERE id=? AND phase=? AND version=?`)
            .run(
              next.phase,
              next.version,
              Option.getOrNull(Option.map(next.grant, Redacted.value)),
              id,
              previous.phase,
              previous.version,
            );

          if (result.changes !== 1) return false;

          if (
            (next.phase === "ready" || next.phase === "closed") &&
            options.acknowledge?.(next.phase === "ready" ? "save" : "close") ===
              false
          )
            throw new StoreError();

          return true;
        }),
    ),
  });
});

export const layer = (options: Options) => {
  const origins = new Set([options.origin, options.plcUrl]);

  for (const origin of origins) {
    const target = new URL(origin);

    if (
      target.hostname !== "localhost" ||
      target.origin !== origin ||
      target.protocol !== "http:"
    )
      throw new StoreError();
  }

  return NodeOAuth.layer({
    clientMetadata: buildAtprotoLoopbackClientMetadata({
      redirect_uris: [callbackFor(options.origin).href],
      scope: "atproto",
    }),
    handleResolver: options.origin,
    plcDirectoryUrl: options.plcUrl,
    allowHttp: true,
    cleanupMs: options.cleanupMs ?? 5000,
    safeFetch: (input, init) => {
      const request = new Request(input, init);

      if (!origins.has(new URL(request.url).origin)) throw new StoreError();

      return options.wire.call(null, request, { redirect: "error" });
    },
  }).pipe(Layer.provide(Layer.effectContext(sqlite(options))));
};
