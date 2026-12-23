import { SqliteClient } from "@effect/sql-sqlite-bun";
import { Context, Effect, Layer, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { expect, it } from "vitest";
import { decodeSources } from "../src/Sources.js";
import { RelayStore } from "../src/Store.js";

const origin = "https://shared.example";
const a = { origin, did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa" };
const b = { origin, did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb" };

const memory = SqliteClient.layer({ filename: ":memory:" });
const withSqlite = Effect.provide(memory);
const database = RelayStore.layer([a, b]).pipe(Layer.provideMerge(memory));

const withDatabase = Effect.provide(database);

it("requires at least one binding and rejects the same DID across providers", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

      const duplicate = yield* encode([
        a,
        { ...a, origin: "https://other.example" },
      ]);

      expect(yield* Effect.flip(decodeSources(duplicate))).toMatchObject({
        _tag: "RelayConfigError",
      });
      expect(yield* Effect.flip(decodeSources("[]"))).toMatchObject({
        _tag: "SchemaError",
      });
      expect(yield* decodeSources(yield* encode([a]))).toEqual([a]);

      yield* Effect.forEach(
        [
          { ...a, origin: "invalid" },
          { ...a, origin: origin + "/path" },
          { ...a, origin: "https://user@shared.example" },
          { ...a, origin: "ftp://shared.example" },
          { ...a, signingKey: "invalid" },
        ],
        (invalid) =>
          Effect.gen(function* () {
            const input = yield* encode([invalid]);
            expect(yield* Effect.flip(decodeSources(input))).toMatchObject({
              _tag: "RelayConfigError",
            });
          }),
        { discard: true },
      );
    }),
  ));

it("validates and normalizes migration destinations for unpinned accounts", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
      const target = "https://new.example";
      const binding = { ...a, migrationOrigins: [target + "/"] };

      expect(yield* decodeSources(yield* encode([binding]))).toEqual([
        { ...a, migrationOrigins: [target] },
      ]);

      yield* Effect.forEach(
        [
          { ...a, migrationOrigins: [target + "/path"] },
          { ...binding, signingKey: "fixed" },
        ],
        (invalid) =>
          Effect.gen(function* () {
            const failure = yield* Effect.flip(
              decodeSources(yield* encode([invalid])),
            );

            expect(failure).toMatchObject({ _tag: "RelayConfigError" });
          }),
        { discard: true },
      );
    }),
  ));

it("rolls back authority and provider state if an identity checkpoint fails", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* RelayStore;
      const sql = yield* SqlClient.SqlClient;
      const target = { ...a, origin: "https://new.example" };

      yield* sql`CREATE TRIGGER fail_hint BEFORE INSERT ON relay_identity
        BEGIN SELECT RAISE(ABORT, 'checkpoint failed'); END`;

      const failure = yield* Effect.flip(
        store.refresh(origin, target, {
          expected: 0,
          cursor: 12,
          body: new Uint8Array([1]),
        }),
      );

      expect(failure).toMatchObject({
        _tag: "RelayStoreError",
        reason: "StorageFailure",
      });
      expect(failure).toHaveProperty("cause", expect.anything());
      expect(yield* store.activeOrigin(a.did)).toBe(origin);
      expect(yield* store.checkpoint(origin)).toEqual({
        cursor: 0,
        body: null,
      });
      expect(yield* Effect.flip(store.checkpoint(target.origin))).toMatchObject(
        {
          _tag: "RelayStoreError",
          reason: "MissingUpstream",
        },
      );
    }).pipe(withDatabase),
  ));

it("rolls back the provider cursor and account head if the log insert fails", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* RelayStore;
      const sql = yield* SqlClient.SqlClient;

      const first = {
        cursor: 9,
        snapshot: new Uint8Array([1]),
        body: new Uint8Array([2]),
      };

      const next = {
        cursor: 12,
        snapshot: new Uint8Array([3]),
        body: new Uint8Array([4]),
      };

      yield* store.requireSnapshots(origin);
      yield* store.append(a, 0, yield* store.head(a.did), first);
      yield* sql`CREATE TRIGGER fail_log BEFORE INSERT ON relay_event
        BEGIN SELECT RAISE(ABORT, 'log is full'); END`;

      const failure = yield* Effect.flip(
        store.append(b, first.cursor, yield* store.head(b.did), next),
      );

      expect(failure).toMatchObject({
        _tag: "RelayStoreError",
        reason: "StorageFailure",
      });
      expect(failure).toHaveProperty("cause", expect.anything());
      expect(yield* store.checkpoint(origin)).toEqual({
        cursor: 9,
        body: first.body,
      });
      expect(yield* store.head(a.did)).toEqual({
        snapshot: first.snapshot,
        detached: 0,
        statusPending: 0,
        inactive: 0,
        activation: null,
        needsSnapshot: 0,
      });
      expect(yield* store.head(b.did)).toEqual({
        snapshot: null,
        detached: 0,
        statusPending: 1,
        inactive: 0,
        activation: null,
        needsSnapshot: 1,
      });
      expect(
        yield* Effect.flip(Stream.runCollect(store.events(2))),
      ).toMatchObject({
        _tag: "RelayFutureCursor",
      });

      yield* sql`DROP TRIGGER fail_log`;
      yield* store.append(b, first.cursor, yield* store.head(b.did), next);
      expect(yield* store.head(b.did)).toEqual({
        snapshot: next.snapshot,
        detached: 0,
        statusPending: 0,
        inactive: 0,
        activation: null,
        needsSnapshot: 0,
      });
      expect(yield* store.checkpoint(origin)).toEqual({
        cursor: 12,
        body: next.body,
      });
    }).pipe(withDatabase, Effect.timeout("3 seconds")),
  ));

it("keeps a second endpoint's cursor independent and rejects stale writes", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* RelayStore;
      const sql = yield* SqlClient.SqlClient;

      yield* sql`INSERT INTO relay_provider (origin, endpoint, cursor)
        VALUES (${origin}, 'example.other.subscribe', 0)`;
      yield* sql`INSERT INTO relay_event (origin, endpoint, upstream_seq, body)
        VALUES (${origin}, 'example.other.subscribe', 7, X'00')`;

      const bytes = new Uint8Array([7]);
      yield* store.append(a, 0, yield* store.head(a.did), {
        cursor: 7,
        snapshot: bytes,
        body: bytes,
      });

      const stale = yield* Effect.flip(
        store.append(b, 0, yield* store.head(b.did), {
          cursor: 8,
          snapshot: bytes,
          body: bytes,
        }),
      );

      expect(stale).toMatchObject({
        _tag: "RelayStoreError",
        reason: "CheckpointChanged",
      });
      expect(yield* store.checkpoint(origin)).toEqual({
        cursor: 7,
        body: bytes,
      });
      expect((yield* store.head(b.did)).snapshot).toBeNull();
      expect(
        yield* sql`SELECT cursor FROM relay_provider WHERE endpoint = 'example.other.subscribe'`,
      ).toEqual([{ cursor: 0 }]);
    }).pipe(withDatabase),
  ));

it("checks hosting status once for a snapshot recovery pending before the lifecycle upgrade", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE relay_expiry (did TEXT PRIMARY KEY, pending INTEGER NOT NULL) STRICT`;
      yield* sql`INSERT INTO relay_expiry VALUES (${a.did}, 1), (${b.did}, 0)`;

      const open = () =>
        Layer.build(RelayStore.layer([a, b])).pipe(
          Effect.map((services) => Context.get(services, RelayStore)),
        );

      const upgraded = yield* open();

      expect((yield* upgraded.head(a.did)).statusPending).toBe(1);
      expect((yield* upgraded.head(b.did)).detached).toBe(1);
      yield* upgraded.account(
        a,
        { cursor: null, body: new Uint8Array() },
        true,
      );

      const restarted = yield* open();

      expect((yield* restarted.head(a.did)).statusPending).toBe(0);
      expect(yield* restarted.expired(origin)).toEqual([a.did]);
    }).pipe(Effect.scoped, withSqlite, Effect.timeout("3 seconds")),
  ));

it("preserves recovery across a stale append and rejects a move superseded by a live status", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* RelayStore;
      const initial = yield* store.head(a.did);
      const body = new Uint8Array([1]);
      yield* store.requireSnapshots(origin);
      expect(
        yield* Effect.flip(
          store.append(a, 0, initial, { cursor: 1, body, snapshot: body }),
        ),
      ).toMatchObject({ reason: "CheckpointChanged" });
      expect((yield* store.head(a.did)).statusPending).toBe(1);
      expect((yield* store.checkpoint(origin)).cursor).toBe(0);

      yield* store.account(a, { expected: 0, cursor: 1, body }, false);
      const target = { ...a, origin: "https://new.example" };
      expect(
        yield* Effect.flip(store.refresh(origin, target, "pendingStatus")),
      ).toMatchObject({ reason: "CheckpointChanged" });
      expect(yield* store.activeOrigin(a.did)).toBe(origin);
      expect((yield* store.head(a.did)).inactive).toBe(1);
    }).pipe(withDatabase),
  ));

it("reports migration SQL errors through the store error channel", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA query_only = ON`;
      const failure = yield* Effect.flip(Layer.build(RelayStore.layer([a])));
      expect(failure).toMatchObject({
        _tag: "RelayStoreError",
        reason: "StorageFailure",
        cause: { _tag: "SqlError" },
      });
    }).pipe(Effect.scoped, withSqlite),
  ));

it("rejects malformed reset rows instead of treating them as absent", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* RelayStore;
      const sql = yield* SqlClient.SqlClient;
      yield* store.rememberReset(origin, 1, new Uint8Array([1]));
      yield* sql`ALTER TABLE relay_reset RENAME TO saved_reset`;
      yield* sql`CREATE VIEW relay_reset AS
        SELECT origin, endpoint, seq, NULL AS body FROM saved_reset`;

      expect(yield* Effect.flip(store.pendingReset(origin, 1))).toMatchObject({
        _tag: "RelayStoreError",
        reason: "StorageFailure",
        cause: { _tag: "SchemaError" },
      });
    }).pipe(withDatabase),
  ));
