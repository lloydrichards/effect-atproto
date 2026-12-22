// https://atproto.com/specs/sync — #identity signals a fresh DID lookup.
import { signingKeypair } from "./support/signing.js";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { SignedRepo, XrpcServer } from "effect-atproto";
import { PostCollection } from "@repo/domain/Post";
import {
  Array as Arr,
  Deferred,
  Effect,
  Layer,
  Logger,
  Stream,
  String as Text,
} from "effect";
import { expect, it } from "vitest";
import { RelayStore } from "../src/Store.js";
import {
  time,
  messages,
  reset,
  commit,
  provider,
  followWithInterval,
  follow,
  database,
  live,
} from "./support/provider.js";

const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";

const identity = messages["#identity"]({
  payload: { seq: 2, did, time, handle: "untrusted.example" },
});

const writes = Effect.gen(function* () {
  const repositories = yield* SignedRepo.Repository;
  const oldKey = yield* signingKeypair;
  const key = yield* signingKeypair;
  const empty = yield* repositories.open(did, null);

  const create = (repo: typeof empty, signer: typeof key, text: string) =>
    repo.stageCreate(signer, PostCollection, text, {
      $type: PostCollection,
      text,
      createdAt: time,
    });

  const first = yield* create(empty, oldKey, "first");
  const current = yield* repositories.open(did, first.snapshot);
  const stale = yield* create(current, oldKey, "stale");
  const next = yield* create(current, key, "next");

  const rotateAfterQueuedWrite = Effect.gen(function* () {
    const queued = yield* repositories.open(did, stale.snapshot);

    return yield* create(queued, key, "rotated");
  });

  return {
    oldKey: oldKey.did(),
    key: key.did(),
    first,
    stale,
    next,
    rotateAfterQueuedWrite,
  };
});

function document(origin: string, key: string) {
  return Response.json({
    id: did,
    verificationMethod: [
      {
        id: "#atproto",
        controller: did,
        type: "Multikey",
        publicKeyMultibase: Text.slice(key, "did:key:".length),
      },
    ],
    service: [
      {
        id: "#atproto_pds",
        type: "AtprotoPersonalDataServer",
        serviceEndpoint: origin,
      },
    ],
  });
}

it.each(["live", "reconnect", "transient failure", "missed hint"] as const)(
  "refreshes the signing key across rotation (%s)",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { oldKey, key, first, next } = yield* writes;

        const host = yield* provider((cursor) => {
          if (scenario === "missed hint") {
            // The only hint on this provider belongs to an unrelated account.
            const unrelated = messages["#identity"]({
              payload: {
                did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb",
                seq: 2,
                time,
              },
            });

            return live(commit(first, 1), unrelated, commit(next, 3));
          }

          if (scenario !== "reconnect")
            return live(commit(first, 1), identity, commit(next, 3));

          if (cursor === 2) return live(identity, commit(next, 3));

          return Stream.make(commit(first, 1), identity).pipe(
            Stream.concat(Stream.fail(XrpcServer.error("InternalServerError"))),
          );
        });

        const source = { origin: host.origin, did };
        let lookups = 0;

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;

          yield* follow(source, () => {
            lookups++;

            if (scenario === "transient failure" && lookups === 2)
              return Effect.succeed(new Response(null, { status: 503 }));

            return Effect.succeed(
              document(host.origin, lookups === 1 ? oldKey : key),
            );
          });

          const events = yield* store
            .events(0)
            .pipe(Stream.take(2), Stream.runCollect);

          expect(
            Arr.map(events, (event) => [event.seq, String(event.commit)]),
          ).toEqual([
            [1, String(first.diff.commit)],
            [2, String(next.diff.commit)],
          ]);

          const attempts = {
            live: [0],
            "missed hint": [0],
            reconnect: [0, 2],
            "transient failure": [0, 1],
          };

          expect(host.cursors).toEqual(attempts[scenario]);
          expect(lookups).toBe(
            scenario === "live" || scenario === "missed hint" ? 2 : 3,
          );
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(3);
        }).pipe(Effect.scoped, Effect.provide(database(source)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it.each(["missing DID", "old key", "wrong destination DID"] as const)(
  "stops without committing unverified progress after %s",
  (fault) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { oldKey, key, first, stale } = yield* writes;

        const host = yield* provider(() =>
          live(commit(first, 1), identity, commit(stale, 3)),
        );

        const destination = "https://new.example";

        const source = {
          origin: host.origin,
          did,
          migrationOrigins: [destination],
        };

        const stopped = yield* Deferred.make<void>();
        let lookups = 0;

        const logger = Logger.make(({ message }) => {
          if (
            Arr.ensure(message).includes(
              "Relay upstream stopped at its last verified cursor",
            )
          )
            Deferred.doneUnsafe(stopped, Effect.void);
        });

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;
          yield* follow(source, (url) => {
            if (url.origin === destination)
              return Effect.succeed(
                discovery(url, true, "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb"),
              );

            if (++lookups === 1)
              return Effect.succeed(document(host.origin, oldKey));

            if (fault === "missing DID")
              return Effect.succeed(new Response(null, { status: 404 }));

            return Effect.succeed(
              document(fault === "old key" ? host.origin : destination, key),
            );
          }).pipe(Effect.provide(Logger.layer([logger])));

          yield* Deferred.await(stopped);
          expect(lookups).toBe(fault === "old key" ? 3 : 2);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(
            fault === "old key" ? 2 : 1,
          );
          expect(yield* store.activeOrigin(did)).toBe(host.origin);
          expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);
        }).pipe(Effect.scoped, Effect.provide(database(source)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

function discovery(url: URL, active: boolean, account = did) {
  return Text.endsWith(url.pathname, "describeRepo")
    ? Response.json({
        did,
        handle: "alice.example",
        handleIsCorrect: true,
        didDoc: { id: did },
        collections: [],
      })
    : Response.json({ did: account, active });
}

it("moves the same DID to an active PDS with a separate cursor and rejects writes from the former PDS", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { oldKey, key, first, stale, next } = yield* writes;

      const old = yield* provider(() =>
        live(commit(first, 1), identity, commit(stale, 3)),
      );

      const resumed = yield* Deferred.make<void>();

      const target = yield* provider((cursor) => {
        if (cursor === 8) Deferred.doneUnsafe(resumed, Effect.void);

        return live(commit(next, 8));
      });

      const source = {
        origin: old.origin,
        did,
        migrationOrigins: [target.origin],
      };

      const requests: Array<string> = [];
      let lookups = 0;

      const transport = (url: URL) => {
        if (url.origin === target.origin) {
          requests.push(url.pathname);

          return Effect.succeed(discovery(url, true));
        }

        return Effect.succeed(
          ++lookups === 1
            ? document(old.origin, oldKey)
            : document(target.origin, key),
        );
      };

      const sqlite = SqliteClient.layer({ filename: ":memory:" });
      const state = yield* Layer.build(sqlite);

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;
        yield* follow(source, transport);

        const events = yield* store
          .events(0)
          .pipe(Stream.take(2), Stream.runCollect);

        expect(Arr.map(events, (event) => String(event.commit))).toEqual([
          String(first.diff.commit),
          String(next.diff.commit),
        ]);
        expect(requests).toEqual([
          "/xrpc/com.atproto.repo.describeRepo",
          "/xrpc/com.atproto.sync.getRepoStatus",
        ]);
        expect(old.cursors).toEqual([0]);
        expect(target.cursors).toEqual([0]);
        expect(yield* store.activeOrigin(did)).toBe(target.origin);

        const rejected = yield* Effect.flip(
          store.append(source, 2, yield* store.head(did), {
            cursor: 3,
            body: stale.diff.blocks,
            snapshot: stale.snapshot,
          }),
        );

        expect(rejected).toMatchObject({ _tag: "RelayStoreError" });
        expect((yield* store.checkpoint(old.origin)).cursor).toBe(2);
        expect((yield* store.checkpoint(target.origin)).cursor).toBe(8);
        expect((yield* store.head(did)).snapshot).toEqual(next.snapshot);
      }).pipe(
        Effect.scoped,
        Effect.provide(RelayStore.layer([source])),
        Effect.provide(state),
      );

      // Reopen the store with the original configuration and the same database.
      yield* Effect.gen(function* () {
        yield* follow(source, transport);
        yield* Deferred.await(resumed);
        expect(old.cursors).toEqual([0]);
        expect(target.cursors).toEqual([0, 8]);
      }).pipe(
        Effect.scoped,
        Effect.provide(RelayStore.layer([source])),
        Effect.provide(state),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("keeps a pinned account moving when an idle DID on the same host cannot resolve", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { oldKey, first } = yield* writes;
      const host = yield* provider(() => live(commit(first, 1)));
      const active = { did, origin: host.origin, signingKey: oldKey };

      const idle = {
        did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb",
        origin: host.origin,
      };

      let lookups = 0;

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(
          active,
          () => {
            lookups++;

            return Effect.succeed(new Response(null, { status: 503 }));
          },
          idle,
        );

        const [saved] = yield* store
          .events(0)
          .pipe(Stream.take(1), Stream.runCollect);

        expect(String(saved?.commit)).toBe(String(first.diff.commit));
        expect(lookups).toBe(0);
        expect(host.cursors).toEqual([0]);
      }).pipe(Effect.scoped, Effect.provide(database(active, idle)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("4 seconds"),
    ),
  ));

it("discovers a move from a quiet host and waits for activation", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { oldKey, first } = yield* writes;
      const old = yield* provider(() => live());
      const target = yield* provider(() => live(commit(first, 8)));

      const source = {
        did,
        origin: old.origin,
        migrationOrigins: [target.origin],
      };

      const pending = yield* Deferred.make<void>();
      let active = false;

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* followWithInterval(50)(source, (url) => {
          if (url.origin !== target.origin)
            return Effect.succeed(document(target.origin, oldKey));

          if (!active && Text.endsWith(url.pathname, "getRepoStatus"))
            Deferred.doneUnsafe(pending, Effect.void);

          return Effect.succeed(discovery(url, active));
        });

        yield* Deferred.await(pending);
        expect(yield* store.activeOrigin(did)).toBe(old.origin);
        expect((yield* store.checkpoint(old.origin)).cursor).toBe(0);
        active = true;

        const [saved] = yield* store
          .events(0)
          .pipe(Stream.take(1), Stream.runCollect);

        expect(String(saved?.commit)).toBe(String(first.diff.commit));
        expect(yield* store.activeOrigin(did)).toBe(target.origin);
        expect((yield* store.checkpoint(target.origin)).cursor).toBe(8);
      }).pipe(Effect.scoped, Effect.provide(database(source)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("indexes a destination peer past an identity hint while the incoming DID awaits activation", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { oldKey, first } = yield* writes;
      const signer = yield* signingKeypair;
      const repositories = yield* SignedRepo.Repository;
      const resident = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
      const empty = yield* repositories.open(resident, null);

      const other = yield* empty.stageCreate(signer, PostCollection, "other", {
        $type: PostCollection,
        text: "other",
        createdAt: time,
      });

      const former = yield* provider(() => live());
      const activate = yield* Deferred.make<void>();

      const target = yield* provider((cursor) => {
        const peerWrite = commit(other, 3);

        if (cursor === 3) return live(peerWrite, commit(first, 4));

        return Stream.make(identity, peerWrite).pipe(
          Stream.concat(
            Stream.fromEffect(Deferred.await(activate)).pipe(
              Stream.map(() => commit(first, 4)),
            ),
          ),
          Stream.concat(Stream.never),
        );
      });

      const source = {
        origin: former.origin,
        did,
        migrationOrigins: [target.origin],
      };

      const peer = {
        origin: target.origin,
        did: resident,
        signingKey: signer.did(),
      };

      let pending = 0;

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(
          source,
          (url) => {
            if (url.origin !== target.origin)
              return Effect.succeed(document(target.origin, oldKey));

            if (!Deferred.isDoneUnsafe(activate)) {
              pending++;

              return Effect.succeed(
                Response.json({ error: "RepoDeactivated" }, { status: 400 }),
              );
            }

            return Effect.succeed(discovery(url, true));
          },
          peer,
        );

        yield* store.events(0).pipe(Stream.take(1), Stream.runDrain);
        expect(pending).toBe(1);
        expect((yield* store.checkpoint(target.origin)).cursor).toBe(3);
        expect(yield* store.activeOrigin(did)).toBe(former.origin);
        expect((yield* store.head(resident)).snapshot).toEqual(other.snapshot);
        yield* Deferred.succeed(activate, undefined);
        yield* store.events(0).pipe(Stream.take(2), Stream.runDrain);
        expect(target.cursors).toEqual([0, 3]);
        expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);
      }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("rebuilds an empty index when the first commit predates key rotation", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, next, key } = yield* writes;

      const initial = messages["#identity"]({ payload: { did, time, seq: 1 } });

      const host = yield* provider(() =>
        live(initial, commit(first, 2), commit(next, 3)),
      );

      const source = { did, origin: host.origin };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, (url) =>
          Effect.succeed(
            url.origin === host.origin
              ? new Response(new Uint8Array(next.snapshot), {
                  headers: { "content-type": "application/vnd.ipld.car" },
                })
              : document(host.origin, key),
          ),
        );

        yield* store.events(0).pipe(Stream.take(1), Stream.runDrain);
        expect((yield* store.head(did)).snapshot).toEqual(next.snapshot);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(3);
      }).pipe(Effect.scoped, Effect.provide(database(source)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("replays the incoming account's only write before a destination peer can pass it", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, oldKey, next, key } = yield* writes;
      const repositories = yield* SignedRepo.Repository;
      const signer = yield* signingKeypair;
      const resident = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
      const empty = yield* repositories.open(resident, null);

      const other = yield* empty.stageCreate(signer, PostCollection, "other", {
        $type: PostCollection,
        text: "other",
        createdAt: time,
      });

      const ready = yield* Deferred.make<void>();
      const former = yield* provider(() => live(commit(first, 1)));

      const target = yield* provider(() =>
        Stream.fromEffect(Deferred.await(ready)).pipe(
          Stream.flatMap(() => live(commit(next, 8), commit(other, 9))),
        ),
      );

      const source = {
        origin: former.origin,
        did,
        migrationOrigins: [target.origin],
      };

      const peer = {
        origin: target.origin,
        did: resident,
        signingKey: signer.did(),
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(
          source,
          (url) => {
            if (url.origin === target.origin)
              return Effect.succeed(discovery(url, true));

            return Effect.succeed(
              Deferred.isDoneUnsafe(ready)
                ? document(target.origin, key)
                : document(former.origin, oldKey),
            );
          },
          peer,
        );

        yield* store.events(0).pipe(Stream.take(1), Stream.runDrain);
        yield* Deferred.succeed(ready, undefined);

        const saved = yield* store
          .events(0)
          .pipe(Stream.take(3), Stream.runCollect);

        expect(Arr.map(saved, (event) => String(event.commit))).toEqual([
          String(first.diff.commit),
          String(next.diff.commit),
          String(other.diff.commit),
        ]);
        expect(target.cursors).toEqual([0, 0]);
        expect((yield* store.checkpoint(target.origin)).cursor).toBe(9);
        expect((yield* store.head(did)).snapshot).toEqual(next.snapshot);
        expect(yield* store.activeOrigin(did)).toBe(target.origin);
      }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("retries an inactive migration and skips former-host events before a remaining account's commit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { oldKey, key, first, stale, next } = yield* writes;
      const repositories = yield* SignedRepo.Repository;
      const signer = yield* signingKeypair;
      const remaining = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
      const empty = yield* repositories.open(remaining, null);

      const other = yield* empty.stageCreate(signer, PostCollection, "other", {
        $type: PostCollection,
        text: "other",
        createdAt: time,
      });

      const old = yield* provider((cursor) => {
        const late = commit(stale, 3);

        if (cursor === 2) return live(identity, late, commit(other, 4));

        return live(commit(first, 1), identity);
      });

      const target = yield* provider(() => live(commit(next, 8)));

      const source = {
        origin: old.origin,
        did,
        migrationOrigins: [target.origin],
      };

      const peer = {
        origin: old.origin,
        did: remaining,
        signingKey: signer.did(),
      };

      let lookups = 0;
      let checks = 0;

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(
          source,
          (url) => {
            if (url.origin === target.origin) {
              if (Text.endsWith(url.pathname, "describeRepo") && ++checks === 1)
                return Effect.succeed(
                  Response.json({ error: "RepoDeactivated" }, { status: 400 }),
                );

              return Effect.succeed(discovery(url, true));
            }

            return Effect.succeed(
              ++lookups === 1
                ? document(old.origin, oldKey)
                : document(target.origin, key),
            );
          },
          peer,
        );

        const saved = yield* store
          .events(0)
          .pipe(Stream.take(3), Stream.runCollect);

        expect(Arr.map(saved, (event) => String(event.commit))).toEqual(
          expect.arrayContaining([
            String(first.diff.commit),
            String(next.diff.commit),
            String(other.diff.commit),
          ]),
        );
        expect(checks).toBe(2);
        expect(old.cursors).toEqual([0, 1, 2]);
        expect((yield* store.checkpoint(old.origin)).cursor).toBe(4);
        expect((yield* store.head(did)).snapshot).toEqual(next.snapshot);
      }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it.each([
  "reconnect",
  "gap without a hint",
  "rotation during download",
] as const)(
  "recovers a pre-rotation write from the newer signed head (%s)",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { first, stale, key, oldKey, rotateAfterQueuedWrite } =
          yield* writes;

        const tip = yield* rotateAfterQueuedWrite;
        const hint = messages["#identity"]({ payload: { did, seq: 3, time } });

        const host = yield* provider((cursor) => {
          if (scenario !== "reconnect")
            return live(commit(first, 1), commit(tip, 4));

          if (cursor === 1)
            return live(
              commit(first, 1),
              commit(stale, 2),
              hint,
              commit(tip, 4),
            );

          return Stream.make(commit(first, 1)).pipe(
            Stream.concat(Stream.fail(XrpcServer.error("InternalServerError"))),
          );
        });

        const source = { did, origin: host.origin };
        let lookups = 0;

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;

          yield* follow(source, (url) => {
            if (url.origin === host.origin)
              return Effect.succeed(
                new Response(new Uint8Array(tip.snapshot), {
                  headers: { "content-type": "application/vnd.ipld.car" },
                }),
              );

            return Effect.succeed(
              document(
                host.origin,
                ++lookups <= (scenario === "rotation during download" ? 2 : 1)
                  ? oldKey
                  : key,
              ),
            );
          });

          const saved = yield* store
            .events(0)
            .pipe(Stream.take(2), Stream.runCollect);

          expect(Arr.map(saved, (event) => String(event.commit))).toEqual([
            String(first.diff.commit),
            String(tip.diff.commit),
          ]);
          expect(saved[1]?.ops).toHaveLength(2);
          expect(host.cursors).toEqual(scenario === "reconnect" ? [0, 1] : [0]);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(4);
        }).pipe(Effect.scoped, Effect.provide(database(source)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it("replays a verified reset after an interrupted download and key rotation", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { oldKey, key, first, stale, rotateAfterQueuedWrite } =
        yield* writes;

      const tip = yield* rotateAfterQueuedWrite;
      const sync = yield* reset(stale, 2);
      const started = yield* Deferred.make<void>();
      const aborted = yield* Deferred.make<void>();

      const host = yield* provider(() =>
        live(commit(first, 1), sync, commit(tip, 3)),
      );

      const source = { did, origin: host.origin };

      const block = Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() => Deferred.succeed(aborted, undefined)),
      );

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, (url) =>
          url.origin === host.origin
            ? block
            : Effect.succeed(document(host.origin, oldKey)),
        ).pipe(Effect.andThen(Deferred.await(started)), Effect.scoped);

        yield* Deferred.await(aborted);
        expect(yield* store.pendingReset(host.origin, 2)).toBeDefined();
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(1);
        expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);

        yield* follow(source, (url) =>
          Effect.succeed(
            url.origin === host.origin
              ? new Response(new Uint8Array(tip.snapshot), {
                  headers: { "content-type": "application/vnd.ipld.car" },
                })
              : document(host.origin, key),
          ),
        );
        yield* store.events(0).pipe(Stream.take(2), Stream.runDrain);
        expect(host.cursors).toEqual([0, 1]);
        expect(yield* store.pendingReset(host.origin, 2)).toBeUndefined();
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(3);
        expect((yield* store.head(did)).snapshot).toEqual(tip.snapshot);
      }).pipe(Effect.scoped, Effect.provide(database(source)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("rejects a signed block for a different DID without fetching a rotation snapshot", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repositories = yield* SignedRepo.Repository;
      const signer = yield* signingKeypair;

      const empty = yield* repositories.open(
        "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb",
        null,
      );

      const wrong = yield* empty.stageCreate(signer, PostCollection, "wrong", {
        $type: PostCollection,
        text: "wrong",
        createdAt: time,
      });

      const event = messages["#commit"]({
        payload: { ...commit(wrong, 1).payload, repo: did },
      });

      const host = yield* provider(() => live(event));
      const source = { did, origin: host.origin };
      const stopped = yield* Deferred.make<void>();

      const logger = Logger.make(({ message }) => {
        if (
          Arr.ensure(message).includes(
            "Relay upstream stopped at its last verified cursor",
          )
        )
          Deferred.doneUnsafe(stopped, Effect.void);
      });

      let downloads = 0;

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, (url) => {
          if (url.origin === host.origin) {
            downloads++;

            return Effect.succeed(new Response(null, { status: 400 }));
          }

          return Effect.succeed(document(host.origin, signer.did()));
        }).pipe(Effect.provide(Logger.layer([logger])));

        yield* Deferred.await(stopped);
        expect(downloads).toBe(0);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(0);
        expect((yield* store.head(did)).snapshot).toBeNull();
      }).pipe(Effect.scoped, Effect.provide(database(source)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));
