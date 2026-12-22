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
  commits,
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

            const status = messages["#account"]({
              payload: { ...unrelated.payload, active: false, seq: 3 },
            });

            return live(commit(first, 1), unrelated, status, commit(next, 4));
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

          const events = yield* commits(store).pipe(
            Stream.take(2),
            Stream.runCollect,
          );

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
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(
            scenario === "missed hint" ? 4 : 3,
          );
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
            if (url.origin === host.origin)
              return Effect.succeed(discovery(url, true));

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

it.each([
  identity,
  messages["#account"]({
    payload: { seq: 2, did, time, active: false, status: "deactivated" },
  }),
])(
  "moves the same DID on a former host's $_tag without hiding it or accepting stale writes",
  (signal) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { oldKey, key, first, stale, next } = yield* writes;

        const old = yield* provider(() =>
          live(commit(first, 1), signal, commit(stale, 3)),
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

          const events = yield* commits(store).pipe(
            Stream.take(2),
            Stream.runCollect,
          );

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
    ),
);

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

        const [saved] = yield* commits(store).pipe(
          Stream.take(1),
          Stream.runCollect,
        );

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

        const [saved] = yield* commits(store).pipe(
          Stream.take(1),
          Stream.runCollect,
        );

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

const peerWrite = Effect.gen(function* () {
  const signer = yield* signingKeypair;
  const repositories = yield* SignedRepo.Repository;
  const resident = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
  const empty = yield* repositories.open(resident, null);

  const other = yield* empty.stageCreate(signer, PostCollection, "other", {
    $type: PostCollection,
    text: "other",
    createdAt: time,
  });

  return { signer, resident, other };
});

// https://github.com/did-method-plc/did-method-plc/blob/main/website/spec/plc-server-openapi3.yaml
it.each([
  ["identity", 404],
  ["commit", 404],
  ["sync", 404],
  ["commit", 410],
  ["sync", 410],
  ["deactivated export", 200],
] as const)(
  "confirms inactivity at a queued %s (PLC %i) and resumes a peer across reconnect",
  (scenario, status) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { oldKey, first, stale } = yield* writes;
        const { signer, resident, other } = yield* peerWrite;
        const missing = status !== 200;

        const signal = yield* {
          identity: Effect.succeed(identity),
          commit: Effect.succeed(commit(stale, 2)),
          sync: reset(stale, 2),
          "deactivated export": reset(stale, 2),
        }[scenario];

        const inactive = messages["#account"]({
          payload: { did, time, seq: 3, active: false, status: "deleted" },
        });

        const host = yield* provider((cursor) => {
          if (cursor === 2) return live(signal, inactive, commit(other, 4));

          // Start with a cold key cache and then replay the original boundary.
          return Stream.make(cursor === 0 ? commit(first, 1) : signal).pipe(
            Stream.concat(Stream.fail(XrpcServer.error("InternalServerError"))),
          );
        });

        const source = {
          origin: host.origin,
          did,
          migrationOrigins: ["https://next.example"],
        };

        const peer = {
          origin: host.origin,
          did: resident,
          signingKey: signer.did(),
        };

        let resolved = false;
        let checks = 0;

        const transport = (url: URL) => {
          if (url.origin !== host.origin) {
            if (resolved && missing)
              return Effect.succeed(new Response(null, { status }));
            resolved = true;

            return Effect.succeed(document(host.origin, oldKey));
          }

          if (url.pathname === "/xrpc/com.atproto.sync.getRepoStatus") {
            checks++;

            return Effect.succeed(
              missing
                ? Response.json({ error: "RepoNotFound" }, { status: 404 })
                : Response.json({ did, active: false, status: "deactivated" }),
            );
          }

          return Effect.succeed(
            Response.json({ error: "RepoDeactivated" }, { status: 400 }),
          );
        };

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;
          yield* follow(source, transport, peer);

          const events = yield* store
            .events(0)
            .pipe(Stream.take(4), Stream.runCollect);

          expect(events).toMatchObject([
            { _tag: "#commit", payload: { repo: did } },
            { _tag: "#account", payload: { did, active: false } },
            { _tag: "#account", payload: { did, active: false } },
            { _tag: "#commit", payload: { repo: resident } },
          ]);
          expect(checks).toBe(1);
          expect(host.cursors).toEqual([0, 1, 2]);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(4);
          const saved = yield* store.head(did);
          expect(saved.inactive).toBe(1);
          expect(saved.snapshot).toEqual(first.snapshot);
          expect((yield* store.head(resident)).snapshot).toEqual(
            other.snapshot,
          );
        }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it("indexes a destination peer past an identity hint while the incoming DID awaits activation", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { oldKey, first } = yield* writes;
      const { signer, resident, other } = yield* peerWrite;

      const former = yield* provider(() => live());
      const activate = yield* Deferred.make<void>();

      const target = yield* provider((cursor) => {
        const frame = commit(other, 3);

        if (cursor === 3) return live(frame, commit(first, 4));

        return Stream.make(identity, frame).pipe(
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

const expired = messages["#info"]({ payload: { name: "OutdatedCursor" } });

it.each(["tombstone", "deactivated export"] as const)(
  "rechecks quiet account status after a %s during recovery",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { first, oldKey } = yield* writes;
        const host = yield* provider(() => live(commit(first, 1), expired));
        const source = { did, origin: host.origin };
        let checks = 0;

        const transport = (url: URL) => {
          if (url.origin !== host.origin)
            return Effect.succeed(
              checks && scenario === "tombstone"
                ? new Response(null, { status: 410 })
                : document(host.origin, oldKey),
            );

          if (Text.endsWith(url.pathname, "getRepoStatus"))
            return Effect.succeed(discovery(url, ++checks === 1));

          return Effect.succeed(
            Response.json({ error: "RepoDeactivated" }, { status: 400 }),
          );
        };

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;
          yield* follow(source, transport);

          const events = yield* store
            .events(0)
            .pipe(Stream.take(2), Stream.runCollect);

          expect(events[1]).toMatchObject({
            _tag: "#account",
            payload: { did, active: false },
          });
          expect(checks).toBe(2);
          expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);
          expect((yield* store.head(did)).inactive).toBe(1);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(1);
        }).pipe(Effect.scoped, Effect.provide(database(source)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it("keeps a peer advancing while the new host awaits activation after a former-host status", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, oldKey, key } = yield* writes;
      const { signer, resident, other } = yield* peerWrite;
      const target = "https://next.example";

      const inactive = messages["#account"]({
        payload: { did, time, seq: 2, active: false, status: "deactivated" },
      });

      const former = yield* provider(() =>
        live(commit(first, 1), inactive, commit(other, 3)),
      );

      const source = { did, origin: former.origin, migrationOrigins: [target] };

      const peer = {
        did: resident,
        origin: former.origin,
        signingKey: signer.did(),
      };

      let lookups = 0;

      const transport = (url: URL) => {
        if (url.origin === target) return Effect.succeed(discovery(url, false));

        return Effect.succeed(
          ++lookups === 1
            ? document(former.origin, oldKey)
            : document(target, key),
        );
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;
        yield* follow(source, transport, peer);
        yield* commits(store).pipe(Stream.take(2), Stream.runDrain);
        expect(former.cursors).toEqual([0]);
        expect(yield* store.activeOrigin(did)).toBe(former.origin);
        expect((yield* store.head(did)).inactive).toBe(0);
        expect((yield* store.head(resident)).snapshot).toEqual(other.snapshot);
        expect((yield* store.checkpoint(former.origin)).cursor).toBe(3);
      }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("discards a destination check superseded by a second expiry", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, oldKey } = yield* writes;
      const { signer, resident, other } = yield* peerWrite;
      const checking = yield* Deferred.make<void>();
      const held = yield* Deferred.make<Response>();

      const host = yield* provider(() =>
        Stream.make(commit(first, 1), expired).pipe(
          Stream.concat(
            Stream.fromEffect(Deferred.await(checking)).pipe(
              Stream.flatMap(() => live(expired, commit(other, 3))),
            ),
          ),
        ),
      );

      const target = yield* provider(() => live());

      const source = {
        origin: host.origin,
        did,
        migrationOrigins: [target.origin],
      };

      const peer = {
        origin: host.origin,
        did: resident,
        signingKey: signer.did(),
      };

      let resolutions = 0;

      const transport = (url: URL) => {
        if (url.origin === target.origin) {
          if (Text.endsWith(url.pathname, "describeRepo"))
            return Effect.succeed(discovery(url, true));

          return Deferred.succeed(checking, undefined).pipe(
            Effect.andThen(Deferred.await(held)),
          );
        }

        if (url.origin !== host.origin)
          return Effect.succeed(
            document(++resolutions === 2 ? target.origin : host.origin, oldKey),
          );

        const account = url.searchParams.get("did");

        if (Text.endsWith(url.pathname, "getRepoStatus"))
          return Effect.succeed(Response.json({ did: account, active: true }));

        const write = account === did ? first : other;

        return Effect.succeed(
          new Response(new Uint8Array(write.snapshot), {
            headers: { "content-type": "application/vnd.ipld.car" },
          }),
        );
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, transport, peer);

        // Quiet recovery can publish the peer before its retained frame.
        // Only the provider cursor proves the second expiry was processed.
        while ((yield* store.checkpoint(host.origin)).cursor < 3)
          yield* Effect.sleep("10 millis");

        expect((yield* store.head(resident)).snapshot).toEqual(other.snapshot);
        yield* Deferred.succeed(held, Response.json({ did, active: true }));

        while ((yield* store.head(did)).statusPending)
          yield* Effect.sleep("10 millis");

        expect(yield* store.activeOrigin(did)).toBe(host.origin);
        expect(target.cursors).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it.each(["skipped", "inherited", "reset", "reactivation"] as const)(
  "reconciles a moved account without losing peer progress (%s)",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { first, oldKey, next, key } = yield* writes;
        const { signer, resident, other } = yield* peerWrite;

        const skipped = scenario === "skipped";
        const reactivating = scenario === "reactivation";
        const inheritedReset = scenario === "reset" || reactivating;
        const head = scenario === "inherited" ? first : next;
        const event = inheritedReset ? yield* reset(first, 8) : commit(head, 8);
        const release = yield* Deferred.make<void>();
        const move = yield* Deferred.make<void>();

        const inactive = messages["#account"]({
          payload: { did, time, seq: 2, active: false },
        });

        const hint = messages["#identity"]({ payload: { did, time, seq: 3 } });

        const former = yield* provider(() =>
          Stream.make(
            commit(first, 1),
            ...(reactivating ? [inactive] : []),
          ).pipe(
            Stream.concat(
              Stream.fromEffect(Deferred.await(move)).pipe(
                Stream.flatMap(() =>
                  scenario === "reset" ? live(expired, hint) : live(hint),
                ),
              ),
            ),
          ),
        );

        const target = yield* provider((cursor) =>
          Stream.fromEffect(Deferred.await(release)).pipe(
            Stream.flatMap(() =>
              cursor === 9
                ? live(commit(other, 9))
                : live(event, commit(other, 9)),
            ),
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
              if (url.origin === target.origin) {
                if (Text.endsWith(url.pathname, "getRepo"))
                  return Effect.succeed(
                    new Response(new Uint8Array(head.snapshot), {
                      headers: { "content-type": "application/vnd.ipld.car" },
                    }),
                  );

                return Effect.succeed(discovery(url, true));
              }

              return Effect.succeed(
                Deferred.isDoneUnsafe(move)
                  ? document(target.origin, head === first ? oldKey : key)
                  : document(former.origin, oldKey),
              );
            },
            peer,
          );

          yield* store
            .events(0)
            .pipe(Stream.take(reactivating ? 2 : 1), Stream.runDrain);

          if (skipped) {
            yield* Deferred.succeed(release, undefined);
            yield* store.events(0).pipe(Stream.take(2), Stream.runDrain);
            expect((yield* store.checkpoint(target.origin)).cursor).toBe(9);
          }

          yield* Deferred.succeed(move, undefined);

          while ((yield* store.activeOrigin(did)) !== target.origin)
            yield* Effect.sleep("5 millis");

          if (!skipped) yield* Deferred.succeed(release, undefined);

          const count = head === first ? 2 : 3;

          const events = yield* store
            .events(0)
            .pipe(
              Stream.take(reactivating ? count + 2 : count),
              Stream.runCollect,
            );

          if (reactivating)
            expect(Arr.map(events, (event) => event._tag)).toEqual([
              "#commit",
              "#account",
              "#account",
              "#commit",
              "#commit",
            ]);

          expect((yield* store.head(did)).snapshot).toEqual(head.snapshot);
          expect((yield* store.head(resident)).snapshot).toEqual(
            other.snapshot,
          );
          expect((yield* store.checkpoint(target.origin)).cursor).toBe(9);
          expect(target.cursors).toEqual([0, skipped ? 9 : 0]);
        }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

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
      const { signer, resident, other } = yield* peerWrite;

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

        yield* commits(store).pipe(Stream.take(1), Stream.runDrain);
        yield* Deferred.succeed(ready, undefined);

        const saved = yield* commits(store).pipe(
          Stream.take(3),
          Stream.runCollect,
        );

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
      const { signer, resident: remaining, other } = yield* peerWrite;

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

        const saved = yield* commits(store).pipe(
          Stream.take(3),
          Stream.runCollect,
        );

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

          const saved = yield* commits(store).pipe(
            Stream.take(2),
            Stream.runCollect,
          );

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

it.each(["missing document", "untrusted destination"] as const)(
  "skips late hints and inactive statuses on a former host (%s)",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { signer, resident, other } = yield* peerWrite;

        const inactive = messages["#account"]({
          payload: { did, time, seq: 3, active: false, status: "deleted" },
        });

        const former = yield* provider(() =>
          live(identity, inactive, commit(other, 4)),
        );

        const target = yield* provider(() => Stream.never);

        const source = {
          did,
          origin: former.origin,
          migrationOrigins: [target.origin],
        };

        const peer = {
          did: resident,
          origin: former.origin,
          signingKey: signer.did(),
        };

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;
          yield* store.refresh(former.origin, { did, origin: target.origin });
          yield* follow(
            source,
            () =>
              Effect.succeed(
                scenario === "missing document"
                  ? new Response(null, { status: 404 })
                  : document("https://untrusted.example", signer.did()),
              ),
            peer,
          );

          const events = yield* commits(store).pipe(
            Stream.take(1),
            Stream.runCollect,
          );

          expect(events[0]?.repo).toBe(resident);
          expect(yield* store.activeOrigin(did)).toBe(target.origin);
          expect((yield* store.head(did)).inactive).toBe(0);
          expect((yield* store.checkpoint(former.origin)).cursor).toBe(4);
        }).pipe(Effect.scoped, Effect.provide(database(source, peer)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it("keeps a current host's deletion when the DID document is gone", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const deletion = messages["#account"]({
        payload: { seq: 1, did, time, active: false, status: "deleted" },
      });

      const host = yield* provider(() => live(deletion));

      const source = {
        origin: host.origin,
        did,
        migrationOrigins: ["https://new.example.com"],
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, () =>
          Effect.succeed(new Response(null, { status: 404 })),
        );

        const saved = yield* store
          .events(0)
          .pipe(Stream.take(1), Stream.runCollect);

        expect(saved).toEqual([deletion]);
        expect((yield* store.head(did)).inactive).toBe(1);
      }).pipe(Effect.scoped, Effect.provide(database(source)));
    }).pipe(Effect.scoped, Effect.timeout("5 seconds")),
  ));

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
