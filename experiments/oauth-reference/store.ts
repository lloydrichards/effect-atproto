/* oxlint-disable effecttsgo/schema-sync -- SQLite claims and transactions are synchronous. The adapter maps codec and database failures into the Effect error channel. */
import { DatabaseSync } from "node:sqlite";
import {
  isAtprotoDid,
  isAtprotoOAuthScope,
  oauthRedirectUriSchema,
  type AtprotoOAuthScope,
  type OAuthRedirectUri,
} from "@atproto/oauth-client";
import { Schema } from "effect";

const Jwk = Schema.Record(Schema.String, Schema.Unknown);
const PendingJson = Schema.fromJsonString(
  Schema.Struct({
    sessionId: Schema.String,
    binding: Schema.String,
    continuation: Schema.Struct({ screen: Schema.String }),
    expiresAt: Schema.Finite,
    did: Schema.String,
    pds: Schema.String,
    issuer: Schema.String,
    redirectUri: Schema.declare(
      (value): value is OAuthRedirectUri =>
        oauthRedirectUriSchema.safeParse(value).success,
    ),
    verifier: Schema.String,
    key: Jwk,
  }),
);

const CredentialsJson = Schema.fromJsonString(
  Schema.Struct({
    tokens: Schema.Struct({
      iss: Schema.String,
      sub: Schema.declare(isAtprotoDid),
      aud: Schema.String,
      scope: Schema.declare(
        (value): value is AtprotoOAuthScope =>
          typeof value === "string" && isAtprotoOAuthScope(value),
      ),
      refresh_token: Schema.optional(Schema.String),
      access_token: Schema.String,
      token_type: Schema.Literal("DPoP"),
      expires_at: Schema.optional(Schema.String),
    }),
    key: Jwk,
  }),
);

type Pending = typeof PendingJson.Type;
export type Credentials = typeof CredentialsJson.Type;
const SessionStatus = Schema.Literals([
  "ready",
  "refreshing",
  "blocked",
  "closed",
]);
const decodeCredentials = Schema.decodeUnknownSync(CredentialsJson);
const encodeCredentials = Schema.encodeSync(CredentialsJson);
const decodePending = Schema.decodeUnknownSync(PendingJson);
const encodePending = Schema.encodeSync(PendingJson);

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS login (
      state TEXT PRIMARY KEY, status TEXT NOT NULL, pending TEXT
    );
    CREATE TABLE IF NOT EXISTS session (
      id TEXT PRIMARY KEY, status TEXT NOT NULL, generation INTEGER NOT NULL,
      attempt TEXT, credentials TEXT
    );
  `);

  function read(id: string) {
    const row = db.prepare("SELECT * FROM session WHERE id = ?").get(id);
    if (!row) return undefined;
    return {
      status: Schema.decodeUnknownSync(SessionStatus)(row.status),
      generation: Number(row.generation),
      credentials:
        row.credentials === null ? null : decodeCredentials(row.credentials),
    };
  }

  return {
    read,
    close: () => db.close(),
    savePending(state: string, pending: Pending) {
      db.prepare("INSERT INTO login VALUES (?, 'pending', ?)").run(
        state,
        encodePending(pending),
      );
    },
    claimLogin(state: string, binding: string, issuer: string, now: number) {
      const row = db
        .prepare(`
        UPDATE login SET status = 'claimed'
        WHERE state = ? AND status = 'pending'
          AND json_extract(pending, '$.binding') = ?
          AND json_extract(pending, '$.issuer') = ?
          AND json_extract(pending, '$.expiresAt') > ?
        RETURNING pending
      `)
        .get(state, binding, issuer, now);
      return row ? decodePending(row.pending) : undefined;
    },
    saveSession(state: string, id: string, credentials: Credentials) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const completed = db
          .prepare(
            "UPDATE login SET status = 'complete', pending = NULL WHERE state = ? AND status = 'claimed'",
          )
          .run(state);
        if (completed.changes !== 1) throw new Error("Missing callback claim");
        db.prepare("INSERT INTO session VALUES (?, 'ready', 0, NULL, ?)").run(
          id,
          encodeCredentials(credentials),
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    claimRefresh(id: string, generation: number, attempt: string) {
      return (
        db
          .prepare(`
        UPDATE session SET status = 'refreshing', attempt = ?
        WHERE id = ? AND generation = ? AND status = 'ready'
      `)
          .run(attempt, id, generation).changes === 1
      );
    },
    finishRefresh(id: string, attempt: string, credentials: Credentials) {
      return (
        db
          .prepare(`
        UPDATE session SET status = 'ready', generation = generation + 1, attempt = NULL, credentials = ?
        WHERE id = ? AND attempt = ? AND status = 'refreshing'
      `)
          .run(encodeCredentials(credentials), id, attempt).changes === 1
      );
    },
    blockRefresh(id: string, attempt: string) {
      db.prepare(`
        UPDATE session SET status = 'blocked', attempt = NULL, credentials = NULL
        WHERE id = ? AND attempt = ? AND status = 'refreshing'
      `).run(id, attempt);
    },
    signOut(id: string) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const saved = read(id);
        db.prepare(`
          UPDATE session SET status = 'closed', attempt = NULL, credentials = NULL WHERE id = ?
        `).run(id);
        db.exec("COMMIT");
        if (!saved) return undefined;
        return {
          status: saved.status,
          credentials: saved.status === "ready" ? saved.credentials : null,
        };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

export type Store = ReturnType<typeof openStore>;
