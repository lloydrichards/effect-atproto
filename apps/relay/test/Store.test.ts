import { SqliteClient } from "@effect/sql-sqlite-bun";
import { Effect, Layer, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { expect, it } from "vitest";
import { decodeSources } from "../src/Sources.js";
import { RelayStore } from "../src/Store.js";

const origin = "https://shared.example";
const a = { origin, did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa" };
const b = { origin, did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb" };

const database = RelayStore.layer([a, b]).pipe(
  Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
);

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

      for (const invalid of [
        { ...a, origin: "invalid" },
        { ...a, origin: origin + "/path" },
        { ...a, origin: "https://user@shared.example" },
        { ...a, origin: "ftp://shared.example" },
        { ...a, signingKey: "invalid" },
      ]) {
        const input = yield* encode([invalid]);
        expect(yield* Effect.flip(decodeSources(input))).toMatchObject({
          _tag: "RelayConfigError",
        });
      }
    }),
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
        cause: expect.anything(),
      });
      expect(yield* store.checkpoint(origin)).toEqual({
        cursor: 9,
        body: first.body,
      });
      expect(yield* store.head(a.did)).toEqual({
        snapshot: first.snapshot,
        needsSnapshot: 0,
      });
      expect(yield* store.head(b.did)).toEqual({
        snapshot: null,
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
        needsSnapshot: 0,
      });
      expect(yield* store.checkpoint(origin)).toEqual({
        cursor: 12,
        body: next.body,
      });
    }).pipe(Effect.provide(database), Effect.timeout("3 seconds")),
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
    }).pipe(Effect.provide(database)),
  ));

it("keeps recovery pending when a write was verified before expiry", () =>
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
      expect((yield* store.head(a.did)).needsSnapshot).toBe(1);
      expect((yield* store.checkpoint(origin)).cursor).toBe(0);
    }).pipe(Effect.provide(database)),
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
    }).pipe(
      Effect.scoped,
      Effect.provide(SqliteClient.layer({ filename: ":memory:" })),
    ),
  ));
