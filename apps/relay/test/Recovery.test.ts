// https://atproto.com/specs/sync — resets and recovery at the provider cursor.
import { signingKeypair } from "./support/signing.js";
import { SignedRepo, XrpcServer } from "effect-atproto";
import { PostCollection } from "@repo/domain/Post";
import { Array as Arr, Deferred, Effect, Logger, Stream } from "effect";
import { expect, it } from "vitest";
import { RelayStore } from "../src/Store.js";
import {
  time,
  messages,
  commit,
  commits,
  provider,
  reset,
  follow,
  database,
  live,
} from "./support/provider.js";

const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const peer = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
const expired = messages["#info"]({ payload: { name: "OutdatedCursor" } });

const writer = Effect.fnUntraced(function* (account = did) {
  const repositories = yield* SignedRepo.Repository;
  const key = yield* signingKeypair;

  const create = Effect.fnUntraced(function* (
    text: string,
    previous?: SignedRepo.StagedWrite,
  ) {
    const repo = yield* repositories.open(account, previous?.snapshot ?? null);

    return yield* repo.stageCreate(key, PostCollection, text, {
      $type: PostCollection,
      text,
      createdAt: time,
    });
  });

  const first = yield* create("first");

  return { first, create, signingKey: key.did() };
});

const snapshot = (write: SignedRepo.StagedWrite) =>
  new Response(new Uint8Array(write.snapshot), {
    headers: { "content-type": "application/vnd.ipld.car" },
  });

it.each(["new", "unchanged"] as const)(
  "accepts a signed reset once across reconnect (%s head)",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { first, create, signingKey } = yield* writer();
        const head = scenario === "new" ? yield* create("next", first) : first;
        const sync = yield* reset(head, 2);
        const tip = yield* create("tip", head);

        const host = yield* provider((cursor) => {
          if (cursor === 2) return live(sync, commit(tip, 3));

          return Stream.make(commit(first, 1), sync).pipe(
            Stream.concat(Stream.fail(XrpcServer.error("InternalServerError"))),
          );
        });

        const source = { did, origin: host.origin, signingKey };
        const expected = scenario === "new" ? [first, head, tip] : [first, tip];
        let downloads = 0;

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;

          yield* follow(source, () => {
            downloads++;

            return Effect.succeed(snapshot(head));
          });

          const saved = yield* commits(store).pipe(
            Stream.take(expected.length),
            Stream.runCollect,
          );

          expect(Arr.map(saved, (event) => String(event.commit))).toEqual(
            Arr.map(expected, (write) => String(write.diff.commit)),
          );
          expect(downloads).toBe(scenario === "new" ? 1 : 0);
          expect(host.cursors).toEqual([0, 2]);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(3);
        }).pipe(Effect.scoped, Effect.provide(database(source)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it("publishes the net transition only when a write during the download reaches the stream", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, create, signingKey } = yield* writer();
      const next = yield* create("next", first);
      const sync = yield* reset(next, 2);
      const started = yield* Deferred.make<void>();
      const later = yield* Deferred.make<ReturnType<typeof commit>>();
      const pending = yield* Deferred.make<Response>();

      const host = yield* provider(() =>
        Stream.make(commit(first, 1), sync).pipe(
          Stream.concat(Stream.fromEffect(Deferred.await(later))),
          Stream.concat(Stream.never),
        ),
      );

      const source = { did, origin: host.origin, signingKey };
      let downloads = 0;

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, () => {
          downloads++;

          return Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(pending)),
          );
        });

        yield* Deferred.await(started);

        const tip = yield* create("tip", next);
        yield* Deferred.succeed(pending, snapshot(tip));
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(1);
        yield* Deferred.succeed(later, commit(tip, 3));

        const saved = yield* commits(store).pipe(
          Stream.take(2),
          Stream.runCollect,
        );

        expect(
          Arr.map(saved, (event) => [event.seq, String(event.commit)]),
        ).toEqual([
          [1, String(first.diff.commit)],
          [2, String(tip.diff.commit)],
        ]);
        expect(saved[1]?.since).toBe(first.diff.rev);
        expect(saved[1]?.ops).toHaveLength(2);
        expect(downloads).toBe(1);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(3);
        expect((yield* store.head(did)).snapshot).toEqual(tip.snapshot);
      }).pipe(Effect.scoped, Effect.provide(database(source)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it.each(["#sync", "OutdatedCursor"] as const)(
  "resumes interrupted %s recovery from the last verified head",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { first, create, signingKey } = yield* writer();
        const next = yield* create("next", first);

        const event =
          scenario === "#sync" ? yield* reset(next, 2) : commit(next, 2);

        const started = yield* Deferred.make<void>();
        const aborted = yield* Deferred.make<void>();

        const host = yield* provider((cursor) =>
          cursor === 0 && scenario === "OutdatedCursor"
            ? live(commit(first, 1), expired, event)
            : live(commit(first, 1), event),
        );

        const source = { did, origin: host.origin, signingKey };

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;

          const blockDownload = (url: URL) => {
            if (url.pathname === "/xrpc/com.atproto.sync.getRepoStatus")
              return Effect.succeed(Response.json({ did, active: true }));

            return Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Deferred.succeed(aborted, undefined)),
            );
          };

          yield* follow(source, blockDownload).pipe(
            Effect.andThen(Deferred.await(started)),
            Effect.scoped,
          );

          yield* Deferred.await(aborted);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(1);
          expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);

          let downloads = 0;

          yield* follow(source, () => {
            downloads++;

            return Effect.succeed(snapshot(next));
          });

          const saved = yield* commits(store).pipe(
            Stream.take(2),
            Stream.runCollect,
          );

          expect(String(saved[1]?.commit)).toBe(String(next.diff.commit));
          expect(downloads).toBe(1);
          expect(host.cursors).toEqual([0, 1]);
          expect((yield* store.head(did)).needsSnapshot).toBe(0);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(2);
        }).pipe(Effect.scoped, Effect.provide(database(source)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it.each(["reset signature", "snapshot signature", "revision"] as const)(
  "preserves the checkpoint on invalid %s while another host advances",
  (fault) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { first, create, signingKey } = yield* writer();
        const next = yield* create("next", first);
        const outsider = yield* writer();
        const forged = yield* outsider.create("forged", first);
        const other = yield* writer(peer);

        const sync = yield* reset(
          fault === "reset signature" ? forged : next,
          2,
        );

        const event =
          fault === "revision"
            ? messages["#sync"]({
                payload: { ...sync.payload, rev: first.diff.rev },
              })
            : sync;

        const stopped = yield* Deferred.make<void>();
        const host = yield* provider(() => live(commit(first, 1), event));

        const healthy = yield* provider(() =>
          Stream.fromEffect(Deferred.await(stopped)).pipe(
            Stream.flatMap(() => live(commit(other.first, 1))),
          ),
        );

        const source = { did, origin: host.origin, signingKey };

        const active = {
          did: peer,
          origin: healthy.origin,
          signingKey: other.signingKey,
        };

        let downloads = 0;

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

          yield* follow(
            source,
            () => {
              downloads++;

              return Effect.succeed(
                snapshot(fault === "snapshot signature" ? forged : next),
              );
            },
            active,
          ).pipe(Effect.provide(Logger.layer([logger])));

          const saved = yield* commits(store).pipe(
            Stream.take(2),
            Stream.runCollect,
          );

          expect(Arr.map(saved, (event) => event.repo)).toEqual([did, peer]);
          expect(downloads).toBe(fault === "snapshot signature" ? 1 : 0);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(1);
          expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);
          expect((yield* store.checkpoint(healthy.origin)).cursor).toBe(1);
        }).pipe(Effect.scoped, Effect.provide(database(source, active)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it("remembers a pending reset when another DID advances the shared cursor before restart", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, create, signingKey } = yield* writer();
      const next = yield* create("next", first);
      const tip = yield* create("tip", next);
      const sync = yield* reset(next, 2);
      const other = yield* writer(peer);
      const boundary = commit(other.first, 3);

      const host = yield* provider((cursor) =>
        cursor === 0
          ? live(commit(first, 1), sync, boundary)
          : live(boundary, commit(tip, 4)),
      );

      const source = { did, origin: host.origin, signingKey };

      const active = {
        did: peer,
        origin: host.origin,
        signingKey: other.signingKey,
      };

      const download = () => Effect.succeed(snapshot(tip));

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, download, active).pipe(
          Effect.andThen(commits(store).pipe(Stream.take(2), Stream.runDrain)),
          Effect.scoped,
        );

        expect((yield* store.checkpoint(host.origin)).cursor).toBe(3);
        expect((yield* store.head(did)).needsSnapshot).toBe(1);
        expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);
        expect((yield* store.head(peer)).needsSnapshot).toBe(0);

        yield* follow(source, download, active);

        const saved = yield* commits(store).pipe(
          Stream.take(3),
          Stream.runCollect,
        );

        expect(Arr.map(saved, (event) => String(event.commit))).toEqual([
          String(first.diff.commit),
          String(other.first.diff.commit),
          String(tip.diff.commit),
        ]);
        expect(host.cursors).toEqual([0, 3]);
        expect((yield* store.head(did)).needsSnapshot).toBe(0);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(4);
      }).pipe(Effect.scoped, Effect.provide(database(source, active)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("keeps a recovered head through repeated expiry, a superseded reset and a replayed commit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, create, signingKey } = yield* writer();
      const missing = yield* create("pruned", first);
      const tip = yield* create("tip", missing);
      const other = yield* writer(peer);

      const boundary = commit(other.first, 3);
      const oldReset = yield* reset(first, 5);

      const host = yield* provider((cursor) =>
        cursor === 0
          ? live(commit(first, 1), expired, boundary)
          : live(expired, commit(missing, 4), oldReset, commit(tip, 6)),
      );

      const source = { origin: host.origin, did, signingKey };

      const active = {
        origin: host.origin,
        did: peer,
        signingKey: other.signingKey,
      };

      let exported = missing;

      const download = (url: URL) => {
        const account = url.searchParams.get("did");

        return Effect.succeed(
          url.pathname === "/xrpc/com.atproto.sync.getRepoStatus"
            ? Response.json({ did: account, active: true })
            : snapshot(account === peer ? other.first : exported),
        );
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;

        yield* follow(source, download, active).pipe(
          Effect.andThen(store.events(0).pipe(Stream.take(3), Stream.runDrain)),
          Effect.scoped,
        );

        expect((yield* store.checkpoint(host.origin)).cursor).toBe(3);
        expect((yield* store.head(did)).snapshot).toEqual(missing.snapshot);
        expect((yield* store.head(did)).needsSnapshot).toBe(0);

        exported = tip;
        yield* follow(source, download, active);

        const log = yield* commits(store).pipe(
          Stream.take(4),
          Stream.runCollect,
        );

        expect(Arr.map(log, (event) => String(event.commit))).toEqual(
          Arr.map([first, other.first, missing, tip], (write) =>
            String(write.diff.commit),
          ),
        );
        expect(host.cursors).toEqual([0, 3]);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(6);
      }).pipe(Effect.scoped, Effect.provide(database(source, active)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it.each(["reactivation", "deactivation", "deletion"] as const)(
  "recovers a pruned %s from the provider after cursor expiry",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { first, create, signingKey } = yield* writer();
        const next = yield* create("next", first);
        const active = scenario === "reactivation";

        const inactive = messages["#account"]({
          payload: { did, seq: 2, time, active: false },
        });

        const host = yield* provider((cursor) => {
          if (cursor > 0)
            return active ? live(expired, commit(next, 5)) : live(expired);

          return active
            ? live(commit(first, 1), inactive)
            : live(commit(first, 1));
        });

        const source = { origin: host.origin, did, signingKey };

        const download = (url: URL) => {
          if (url.pathname !== "/xrpc/com.atproto.sync.getRepoStatus")
            return Effect.succeed(snapshot(next));

          return Effect.succeed(
            scenario === "deletion"
              ? Response.json({ error: "RepoNotFound" }, { status: 400 })
              : Response.json({ did, active }),
          );
        };

        yield* Effect.gen(function* () {
          const store = yield* RelayStore;

          yield* follow(source, download).pipe(
            Effect.andThen(
              store
                .events(0)
                .pipe(Stream.take(active ? 2 : 1), Stream.runDrain),
            ),
            Effect.scoped,
          );

          yield* follow(source, download);

          const events = yield* store
            .events(0)
            .pipe(Stream.take(active ? 4 : 2), Stream.runCollect);

          expect(events[active ? 2 : 1]).toMatchObject({
            _tag: "#account",
            payload: { did, active },
          });

          if (active)
            expect(events[3]).toMatchObject({
              _tag: "#commit",
              payload: { rev: next.diff.rev },
            });

          expect((yield* store.checkpoint(host.origin)).cursor).toBe(
            active ? 5 : 1,
          );
          expect((yield* store.head(did)).inactive).toBe(active ? 0 : 1);
        }).pipe(Effect.scoped, Effect.provide(database(source)));
      }).pipe(
        Effect.scoped,
        Effect.provide(SignedRepo.Repository.layer),
        Effect.timeout("8 seconds"),
      ),
    ),
);

// https://github.com/bluesky-social/atproto/blob/c359beb45a1565b88ccae524c5ba6215e45d2bff/packages/pds/src/api/com/atproto/sync/util.ts#L9-L17
it("hides a missing repo before advancing past its retained write to a peer's commit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, create, signingKey } = yield* writer();
      const retained = yield* create("retained", first);
      const other = yield* writer(peer);

      const host = yield* provider(() =>
        live(
          commit(first, 1),
          expired,
          commit(retained, 4),
          commit(other.first, 5),
        ),
      );

      const source = { origin: host.origin, did, signingKey };

      const active = {
        origin: host.origin,
        did: peer,
        signingKey: other.signingKey,
      };

      const download = (url: URL) => {
        if (url.pathname !== "/xrpc/com.atproto.sync.getRepoStatus")
          return Effect.succeed(snapshot(other.first));

        return Effect.succeed(
          url.searchParams.get("did") === did
            ? Response.json({ error: "RepoNotFound" }, { status: 404 })
            : Response.json({ did: peer, active: true }),
        );
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;
        yield* follow(source, download, active);

        const events = yield* store
          .events(0)
          .pipe(Stream.take(3), Stream.runCollect);

        expect(events).toMatchObject([
          { _tag: "#commit", payload: { repo: did } },
          { _tag: "#account", payload: { did, active: false } },
          { _tag: "#commit", payload: { repo: peer } },
        ]);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(5);
        expect((yield* store.head(did)).snapshot).toEqual(first.snapshot);
        expect((yield* store.head(did)).inactive).toBe(1);
      }).pipe(Effect.scoped, Effect.provide(database(source, active)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("discards an inactive reply superseded by another expiry while a peer advances", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, signingKey } = yield* writer();
      const other = yield* writer(peer);
      const next = yield* other.create("next", other.first);

      const inactive = messages["#account"]({
        payload: { did, seq: 2, time, active: false },
      });

      const started = yield* Deferred.make<void>();
      const held = yield* Deferred.make<Response>();

      const host = yield* provider((cursor) =>
        cursor === 0
          ? live(commit(first, 1), inactive, expired, commit(other.first, 3))
          : Stream.fromEffect(Deferred.await(started)).pipe(
              Stream.flatMap(() => live(expired, commit(next, 5))),
            ),
      );

      const source = { origin: host.origin, did, signingKey };

      const active = {
        origin: host.origin,
        did: peer,
        signingKey: other.signingKey,
      };

      let checks = 0;

      const download = (url: URL) => {
        const account = url.searchParams.get("did");

        if (url.pathname === "/xrpc/com.atproto.sync.getRepoStatus") {
          if (account === did && ++checks === 1) {
            return Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(held)),
            );
          }

          return Effect.succeed(Response.json({ did: account, active: true }));
        }

        if (account === did) return Effect.succeed(snapshot(first));

        return Effect.succeed(snapshot(checks === 0 ? other.first : next));
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;
        yield* follow(source, download, active).pipe(
          Effect.andThen(store.events(0).pipe(Stream.take(3), Stream.runDrain)),
          Effect.scoped,
        );
        expect((yield* store.head(did)).statusPending).toBe(1);

        yield* follow(source, download, active);
        yield* store.events(3).pipe(Stream.take(2), Stream.runDrain);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(5);
        yield* Deferred.succeed(held, Response.json({ did, active: false }));

        const restored = yield* store
          .events(4)
          .pipe(Stream.drop(1), Stream.take(2), Stream.runCollect);

        expect(restored).toMatchObject([
          { _tag: "#account", payload: { did, active: true } },
          { _tag: "#sync", payload: { did, rev: first.diff.rev } },
        ]);
        expect(checks).toBe(2);
        expect((yield* store.head(did)).inactive).toBe(0);
        expect((yield* store.head(peer)).snapshot).toEqual(next.snapshot);
      }).pipe(Effect.scoped, Effect.provide(database(source, active)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));

it("discards a late snapshot after a retained write and a second expiry", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { first, create, signingKey } = yield* writer();
      const stale = yield* create("stale", first);
      const tip = yield* create("tip", stale);
      const started = yield* Deferred.make<void>();
      const held = yield* Deferred.make<Response>();
      const retry = yield* Deferred.make<void>();

      const host = yield* provider(() =>
        Stream.make(commit(first, 1), expired).pipe(
          Stream.concat(
            Stream.fromEffect(Deferred.await(started)).pipe(
              Stream.flatMap(() => live(commit(tip, 2), expired)),
            ),
          ),
        ),
      );

      const source = { did, origin: host.origin, signingKey };
      let requests = 0;

      const download = (url: URL) => {
        if (url.pathname === "/xrpc/com.atproto.sync.getRepoStatus")
          return Effect.succeed(Response.json({ did, active: true }));

        requests++;

        if (requests === 1)
          return Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(held)),
          );

        if (requests === 2) return Effect.succeed(snapshot(tip));

        return Deferred.succeed(retry, undefined).pipe(
          Effect.andThen(Effect.never),
        );
      };

      yield* Effect.gen(function* () {
        const store = yield* RelayStore;
        yield* follow(source, download);
        yield* store.events(0).pipe(Stream.take(2), Stream.runDrain);

        while (!(yield* store.head(did)).needsSnapshot) yield* Effect.yieldNow;

        yield* Deferred.succeed(held, snapshot(stale));
        yield* Deferred.await(retry);
        const saved = yield* store.head(did);
        expect(saved.snapshot).toEqual(tip.snapshot);
        expect(saved.needsSnapshot).toBe(1);
        expect((yield* store.checkpoint(host.origin)).cursor).toBe(2);
        expect(
          yield* Effect.flip(Stream.runCollect(store.events(3))),
        ).toMatchObject({
          _tag: "RelayFutureCursor",
        });
      }).pipe(Effect.scoped, Effect.provide(database(source)));
    }).pipe(
      Effect.scoped,
      Effect.provide(SignedRepo.Repository.layer),
      Effect.timeout("8 seconds"),
    ),
  ));
