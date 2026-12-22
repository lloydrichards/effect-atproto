import { signingKeypair } from "./support/signing.js";
import { BunFileSystem, BunHttpServer } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import {
  Identity,
  LexCbor,
  SignedRepo,
  type Xrpc,
  XrpcClient,
  XrpcGroup,
  XrpcServer,
} from "effect-atproto";
import { subscribeRepos, Commit } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Context,
  Data,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Logger,
  Predicate,
  Redacted,
  Schema,
  Stream,
  String as Text,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { Socket } from "effect/socket";
import { SqlClient } from "effect/sql";
import { expect, it, vi } from "vitest";
import {
  createRecord,
  deleteRecord,
  PostCollection,
  putRecord,
} from "../../pds/src/pds/Contract.js";
import { localSession } from "../../pds/src/pds/LocalSession.js";
import { PdsRepository } from "../../pds/src/pds/Repository.js";
import { PdsRoutes } from "../../pds/src/pds/Routes.js";
import { ingestion, RelayRoutes } from "../src/Relay.js";
import { decodeSources } from "../src/Sources.js";
import { RelayStore } from "../src/Store.js";
import {
  RejectedCommit,
  resolveSource,
  verifyCommit,
  type RelaySource,
} from "../src/Verify.js";

const token = Text.repeat("c", 64);
const Core = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));
const Client = Layer.merge(Core, Socket.layerWebSocketConstructorGlobal);

function launch<A, E, R>(routes: Layer.Layer<A, E, R>) {
  return Layer.build(
    HttpRouter.serve(routes, {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(
        BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }),
      ),
    ),
  ).pipe(
    Effect.map((context) =>
      HttpServer.formatAddress(
        Context.get(context, HttpServer.HttpServer).address,
      ),
    ),
  );
}

const startPds = Effect.fn("Test.startPds")(function* (
  directory: string,
  label: "a" | "b",
) {
  const did = `did:plc:${Text.repeat(label, 24)}` as const;
  const key = yield* signingKeypair;

  const repo = PdsRepository.layer({ did, key }).pipe(
    Layer.provide(
      SqliteClient.layer({ filename: `${directory}/pds-${label}.sqlite` }),
    ),
  );

  const origin = yield* launch(
    PdsRoutes.pipe(
      Layer.provide([repo, localSession(did, Redacted.make(token))]),
    ),
  );

  return { origin, did, signingKey: key.did() };
});

class Connections {
  private readonly blocked = new Set<string>();
  private readonly sockets = new Map<
    string,
    ReturnType<typeof Socket.WebSocketConstructor.Service>
  >();
  private readonly cursors = new Map<string, Array<string>>();

  // Override only the event stream. Snapshot downloads still reach the PDS.
  constructor(private readonly streamOrigin?: string) {}

  readonly connect =
    (open: typeof Socket.WebSocketConstructor.Service) => (url: string) => {
      const target = new URL(url);
      const origin = Text.replace(target.origin, /^ws/, "http");

      if (this.streamOrigin) target.host = new URL(this.streamOrigin).host;

      const socket = open(target.href);

      if (this.blocked.has(origin)) {
        socket.close();

        return socket;
      }

      this.sockets.set(origin, socket);
      const history = this.cursors.get(origin) ?? [];
      history.push(target.searchParams.get("cursor") ?? "");
      this.cursors.set(origin, history);

      return socket;
    };

  pause(origin: string) {
    return Effect.callback<void>((resume) => {
      this.blocked.add(origin);
      const socket = this.sockets.get(origin);

      if (!socket || socket.readyState === 3) {
        resume(Effect.void);

        return;
      }

      const closed = () => resume(Effect.void);
      socket.addEventListener("close", closed, { once: true });
      socket.close(1000, "Test disconnect");

      return Effect.sync(() => socket.removeEventListener("close", closed));
    });
  }

  resume(origin: string) {
    this.blocked.delete(origin);
  }

  attempts(origin: string): ReadonlyArray<string> {
    return this.cursors.get(origin) ?? [];
  }
}

const startRelay = Effect.fn("Test.startRelay")(function* (
  database: string,
  sources: ReadonlyArray<RelaySource>,
  connections: Connections,
) {
  const store = RelayStore.layer(sources).pipe(
    Layer.provide(SqliteClient.layer({ filename: database })),
  );

  const workers = ingestion(sources).pipe(
    Layer.provide(Core),
    Layer.provide(
      Layer.succeed(
        Socket.WebSocketConstructor,
        connections.connect(yield* Socket.WebSocketConstructor),
      ),
    ),
  );

  return yield* launch(
    RelayRoutes.pipe(Layer.provide(workers), Layer.provide(store)),
  );
});

const post = Effect.fn("Test.post")(function* (
  source: RelaySource,
  text: string,
) {
  const xrpc = yield* XrpcClient;

  return yield* xrpc
    .procedure(createRecord, {
      origin: source.origin,
      input: {
        repo: source.did,
        collection: PostCollection,
        record: {
          $type: PostCollection,
          text,
          createdAt: "2026-12-17T00:00:00Z",
        },
      },
    })
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
});

const replay = Effect.fn("Test.replay")(function* (
  origin: string,
  count: number,
  cursor = 0,
) {
  const xrpc = yield* XrpcClient;

  return yield* xrpc
    .subscribe(subscribeRepos, { origin, params: { cursor } })
    .pipe(
      Stream.filter(
        (message): message is Extract<typeof message, { _tag: "#commit" }> =>
          Predicate.isTagged(message, "#commit"),
      ),
      Stream.map((message) => message.payload),
      Stream.take(count),
      Stream.runCollect,
    );
});

function run<A, E>(
  program: Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Socket.WebSocketConstructor
    | XrpcClient
    | SignedRepo.Repository
  >,
) {
  return Effect.runPromise(
    program.pipe(
      Effect.provide([
        Client,
        BunFileSystem.layer,
        SignedRepo.Repository.layer,
      ]),
      Effect.timeout("15 seconds"),
    ),
  );
}

it("resumes each PDS independently and replays a single Relay sequence after restart", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const a = yield* startPds(directory, "a");
        const b = yield* startPds(directory, "b");
        const database = directory + "/relay.sqlite";

        const beforeRestart = yield* Effect.scoped(
          Effect.gen(function* () {
            const sockets = new Connections();
            const relay = yield* startRelay(database, [a, b], sockets);
            const a1 = yield* post(a, "A1");
            const a2 = yield* post(a, "A2");
            expect(
              Arr.map(yield* replay(relay, 2), (value) => String(value.commit)),
            ).toEqual([a1.commit.cid, a2.commit.cid]);
            const b1 = yield* post(b, "B1");
            yield* replay(relay, 3);

            yield* sockets.pause(a.origin);
            const a3 = yield* post(a, "A3 while A is disconnected");
            const b2 = yield* post(b, "B2 while A is disconnected");
            const whileAIsDown = yield* replay(relay, 4);
            expect(String(whileAIsDown[3]?.commit)).toBe(b2.commit.cid);
            expect(sockets.attempts(b.origin)).toEqual(["0"]);

            sockets.resume(a.origin);
            const afterAResumes = yield* replay(relay, 5);
            expect(String(afterAResumes[4]?.commit)).toBe(a3.commit.cid);
            expect(sockets.attempts(a.origin)).toEqual(["0", "2"]);

            yield* sockets.pause(b.origin);
            const b3 = yield* post(b, "B3 while B is disconnected");
            const a4 = yield* post(a, "A4 while B is disconnected");
            const whileBIsDown = yield* replay(relay, 6);
            expect(String(whileBIsDown[5]?.commit)).toBe(a4.commit.cid);
            expect(sockets.attempts(a.origin)).toEqual(["0", "2"]);

            sockets.resume(b.origin);
            const complete = yield* replay(relay, 7);
            expect(sockets.attempts(b.origin)).toEqual(["0", "2"]);
            expect(
              Arr.map(complete, (event) => [event.seq, String(event.commit)]),
            ).toEqual([
              [1, a1.commit.cid],
              [2, a2.commit.cid],
              [3, b1.commit.cid],
              [4, b2.commit.cid],
              [5, a3.commit.cid],
              [6, a4.commit.cid],
              [7, b3.commit.cid],
            ]);

            return complete;
          }),
        );

        const sockets = new Connections();
        const relay = yield* startRelay(database, [a, b], sockets);
        const replayed = yield* replay(relay, 3, 5);
        expect(replayed).toEqual(Arr.drop(beforeRestart, 4));

        const a5 = yield* post(a, "A5 after Relay restart");
        const firstNew = yield* replay(relay, 2, 7);
        expect(String(firstNew[1]?.commit)).toBe(a5.commit.cid);
        const b4 = yield* post(b, "B4 after Relay restart");
        const secondNew = yield* replay(relay, 2, 8);
        expect(String(secondNew[1]?.commit)).toBe(b4.commit.cid);
        expect(sockets.attempts(a.origin)).toEqual(["4"]);
        expect(sockets.attempts(b.origin)).toEqual(["3"]);
      }),
    ),
  ));

// https://atproto.com/specs/event-stream — one sequence per provider and endpoint.
it("resumes one shared subscription and verifies each DID against its own previous head", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const a = yield* startPds(directory, "a");
        const b = yield* startPds(directory, "b");
        const a1 = yield* post(a, "A first");
        const b1 = yield* post(b, "B first");
        const a2 = yield* post(a, "A next");
        const b2 = yield* post(b, "B next");

        const [firstA, nextA] = yield* replay(a.origin, 2);
        const [firstB, nextB] = yield* replay(b.origin, 2);

        if (!firstA || !nextA || !firstB || !nextB)
          return yield* Effect.die("Missing signed commits");

        const messages =
          Data.taggedEnum<Xrpc.SubscriptionMessage<typeof subscribeRepos>>();

        const commit = (payload: Commit, seq: number) =>
          messages["#commit"]({ payload: { ...payload, seq } });

        const upstream = XrpcGroup.make("shared-pds", subscribeRepos);
        const saved = commit(firstB, 21);

        const handlers = XrpcServer.handlers<typeof upstream, never>(
          upstream,
          (builder) =>
            builder.handle(subscribeRepos, ({ params }) =>
              (params.cursor === 0
                ? Stream.make(commit(firstA, 10), saved)
                : Stream.make(saved, commit(nextA, 22), commit(nextB, 30))
              ).pipe(Stream.concat(Stream.never)),
            ),
        );

        const origin = yield* launch(
          XrpcServer.layer(upstream).pipe(Layer.provide(handlers)),
        );

        const json = yield* Schema.encodeEffect(
          Schema.fromJsonString(Schema.Unknown),
        )([
          { ...a, origin: origin + "/" },
          { ...b, origin },
        ]);

        const sources = yield* decodeSources(json);

        const database = directory + "/shared.sqlite";
        const sockets = new Connections();

        yield* Effect.scoped(
          Effect.gen(function* () {
            const relay = yield* startRelay(database, sources, sockets);
            const events = yield* replay(relay, 2);

            expect(Arr.map(events, (event) => String(event.commit))).toEqual([
              a1.commit.cid,
              b1.commit.cid,
            ]);
          }),
        );

        const restarted = yield* startRelay(
          database,
          Arr.reverse(sources),
          sockets,
        );

        const events = yield* replay(restarted, 4);

        expect(sockets.attempts(origin)).toEqual(["0", "21"]);
        expect(
          Arr.map(events, (event) => [
            event.seq,
            event.repo,
            String(event.commit),
          ]),
        ).toEqual([
          [1, a.did, a1.commit.cid],
          [2, b.did, b1.commit.cid],
          [3, a.did, a2.commit.cid],
          [4, b.did, b2.commit.cid],
        ]);
      }),
    ),
  ));

it("migrates a demo database without renumbering events or losing the saved replay boundary", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const source = yield* startPds(directory, "a");
        const first = yield* post(source, "Before migration");
        const [event] = yield* replay(source.origin, 1);

        if (!event) return yield* Effect.die("Missing signed commit");

        const snapshot = yield* verifyCommit(source, null, event);
        const encode = Schema.encodeEffect(LexCbor.from(Commit));
        const upstream = yield* encode(event);

        // Recovered events retain a distinct original upstream body.
        const published = yield* encode({
          ...event,
          time: "2000-01-01T00:00:00Z",
        });

        const database = directory + "/legacy.sqlite";

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`CREATE TABLE relay_source (
            origin TEXT PRIMARY KEY, did TEXT NOT NULL UNIQUE, signing_key TEXT NOT NULL,
            cursor INTEGER NOT NULL DEFAULT 0, snapshot BLOB
          ) STRICT`;
          yield* sql`CREATE TABLE relay_event (
            seq INTEGER PRIMARY KEY AUTOINCREMENT, origin TEXT NOT NULL,
            upstream_seq INTEGER NOT NULL, body BLOB NOT NULL, upstream_body BLOB,
            UNIQUE (origin, upstream_seq)
          ) STRICT`;
          yield* sql`INSERT INTO relay_source VALUES
            (${source.origin}, ${source.did}, ${source.signingKey}, 1, ${snapshot})`;
          yield* sql`INSERT INTO relay_event VALUES (7, ${source.origin}, 1, ${published}, ${upstream})`;
        }).pipe(Effect.provide(SqliteClient.layer({ filename: database })));

        const wrong = RelayStore.layer([
          { ...source, signingKey: "different" },
        ]).pipe(Layer.provide(SqliteClient.layer({ filename: database })));

        const failure = yield* Effect.flip(Effect.scoped(Layer.build(wrong)));
        expect(failure).toMatchObject({ _tag: "RelayStoreError" });

        const legacy = yield* SqlClient.SqlClient.use(
          (sql) => sql`SELECT cursor FROM relay_source`,
        ).pipe(Effect.provide(SqliteClient.layer({ filename: database })));

        expect(legacy).toEqual([{ cursor: 1 }]);

        const sockets = new Connections();
        const second = yield* post(source, "After migration");

        yield* Effect.scoped(
          Effect.gen(function* () {
            const relay = yield* startRelay(database, [source], sockets);
            const [saved, next] = yield* replay(relay, 2, 7);
            expect(saved?.time).toBe("2000-01-01T00:00:00Z");
            expect(String(saved?.commit)).toBe(first.commit.cid);
            expect(next?.seq).toBe(8);
            expect(String(next?.commit)).toBe(second.commit.cid);
            expect(next?.since).toBe(first.commit.rev);
          }),
        );

        const relay = yield* startRelay(database, [source], sockets);
        const third = yield* post(source, "After restart");
        const [, next] = yield* replay(relay, 2, 8);
        expect(String(next?.commit)).toBe(third.commit.cid);
        expect(sockets.attempts(source.origin)).toEqual(["1", "2"]);
      }),
    ),
  ));

it("backfills edits and deletes across a pruned gap and resumes from the matched head", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const source = yield* startPds(directory, "a");
        const database = directory + "/relay.sqlite";
        const first = yield* post(source, "First retained update");
        const doomed = yield* post(source, "To be deleted");

        yield* Effect.scoped(
          Effect.gen(function* () {
            const relay = yield* startRelay(
              database,
              [source],
              new Connections(),
            );

            const events = yield* replay(relay, 2);

            expect(events[1]?.commit.toString()).toBe(doomed.commit.cid);
          }),
        );

        const xrpc = yield* XrpcClient;
        const prefixLength = `at://${source.did}/${PostCollection}/`.length;

        const authorized = Effect.provideService(FetchHttpClient.RequestInit, {
          headers: { authorization: `Bearer ${token}` },
        });

        const edited = yield* xrpc
          .procedure(putRecord, {
            origin: source.origin,
            input: {
              repo: source.did,
              collection: PostCollection,
              rkey: Text.slice(first.uri, prefixLength),
              swapRecord: first.cid,
              record: {
                $type: PostCollection,
                text: "Pruned edit",
                createdAt: "2026-12-17T00:00:00Z",
              },
            },
          })
          .pipe(authorized);

        yield* xrpc
          .procedure(deleteRecord, {
            origin: source.origin,
            input: {
              repo: source.did,
              collection: PostCollection,
              rkey: Text.slice(doomed.uri, prefixLength),
              swapRecord: doomed.cid,
            },
          })
          .pipe(authorized);

        const tip = yield* post(source, "Current snapshot head");

        const upstreamDb = yield* Layer.build(
          SqliteClient.layer({ filename: directory + "/pds-a.sqlite" }),
        );

        const sql = Context.get(upstreamDb, SqlClient.SqlClient);

        yield* sql`DELETE FROM pds_repo_event WHERE seq = 3`;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const sockets = new Connections();
            const relay = yield* startRelay(database, [source], sockets);
            const [, , recovered] = yield* replay(relay, 3);

            if (recovered === undefined)
              return yield* Effect.die("Expected a recovered update.");

            expect(sockets.attempts(source.origin)).toEqual(["2"]);
            expect(recovered.commit.toString()).toBe(tip.commit.cid);
            expect(recovered.since).toBe(doomed.commit.rev);
            expect(
              new Set(
                Arr.map(
                  recovered.ops,
                  (op) => `${op.action}:${String(op.cid)}`,
                ),
              ),
            ).toEqual(
              new Set([
                `update:${edited.cid}`,
                "delete:null",
                `create:${tip.cid}`,
              ]),
            );
          }),
        );

        const sockets = new Connections();
        const relay = yield* startRelay(database, [source], sockets);
        const next = yield* post(source, "New update after recovery");
        const events = yield* replay(relay, 4);

        expect(sockets.attempts(source.origin)).toEqual(["5"]);
        expect(Arr.map(events, ({ commit }) => commit.toString())).toEqual([
          first.commit.cid,
          doomed.commit.cid,
          tip.commit.cid,
          next.commit.cid,
        ]);
      }),
    ),
  ));

it("discovers a controlled Multikey only when the DID document binds the configured PDS", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const origin = "http://localhost:9001";
      const did = "did:web:localhost%3A9001";
      const key = yield* signingKeypair;
      const signingKey = key.did();

      const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() =>
        Promise.resolve(
          Response.json({
            id: did,
            verificationMethod: [
              {
                id: "#atproto",
                controller: did,
                type: "Multikey",
                publicKeyMultibase: "z1234",
              },
              {
                id: did + "#atproto",
                controller: did,
                type: "Multikey",
                publicKeyMultibase: Text.slice(signingKey, "did:key:".length),
              },
            ],
            service: [
              {
                id: "#atproto_pds",
                type: "AtprotoPersonalDataServer",
                serviceEndpoint: origin,
              },
            ],
          }),
        ),
      );

      const resolve = (configuredOrigin: string) =>
        resolveSource({ origin: configuredOrigin, did }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

      const resolved = yield* resolve(origin);

      expect(resolved.signingKey).toBe(signingKey);

      const wrongOrigin = yield* Effect.flip(resolve(origin + "0"));

      expect(wrongOrigin.message).toContain("different PDS");
      expect(fetch).toHaveBeenCalledTimes(2);
    }).pipe(
      Effect.provide(
        Identity.Resolver.layer({ allowDevelopment: true }).pipe(
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
    ),
  ));

it("resolves an unpinned signing key after transient DID lookup failures", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const source = yield* startPds(directory, "a");
        const origin = Text.replace(source.origin, "127.0.0.1", "localhost");
        const postResult = yield* post(source, "Waiting for identity lookup");

        const fetch = vi
          .fn<typeof globalThis.fetch>()
          .mockRejectedValueOnce(new TypeError("Temporary network outage"))
          .mockResolvedValueOnce(new Response(null, { status: 503 }))
          .mockImplementation(() =>
            Promise.resolve(
              Response.json({
                id: source.did,
                verificationMethod: [
                  {
                    id: "#atproto",
                    controller: source.did,
                    type: "Multikey",
                    publicKeyMultibase: Text.slice(
                      source.signingKey,
                      "did:key:".length,
                    ),
                  },
                ],
                service: [
                  {
                    id: "#atproto_pds",
                    type: "AtprotoPersonalDataServer",
                    serviceEndpoint: origin,
                  },
                ],
              }),
            ),
          );

        const relay = yield* startRelay(
          directory + "/relay.sqlite",
          [{ did: source.did, origin }],
          new Connections(),
        ).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        const [event] = yield* replay(relay, 1).pipe(
          Effect.timeout("3 seconds"),
        );

        expect(event?.commit.toString()).toBe(postResult.commit.cid);
        expect(fetch).toHaveBeenCalledTimes(3);
      }),
    ),
  ));

// https://atproto.com/specs/event-stream — replay can include the saved event.
// Interrupt after one real signed commit, then control what the Relay sees on resume.
type Replay = "inclusive" | "exclusive" | "expired" | "changed" | "repeated";

const startReplay = Effect.fnUntraced(function* (policy: Replay) {
  const directory = yield* FileSystem.FileSystem.use((fs) =>
    fs.makeTempDirectoryScoped(),
  );

  const source = yield* startPds(directory, "a");
  const first = yield* post(source, "Saved boundary");
  const second = yield* post(source, "First unseen commit");
  const third = yield* post(source, "Snapshot head");
  const [boundary, next, tip] = yield* replay(source.origin, 3);

  if (!boundary || !next || !tip)
    return yield* Effect.die("Missing PDS commits");

  const messages =
    Data.taggedEnum<Xrpc.SubscriptionMessage<typeof subscribeRepos>>();

  const commit = (payload: Commit) => messages["#commit"]({ payload });
  const released = yield* Deferred.make<void>();
  const upstream = XrpcGroup.make("transient-upstream", subscribeRepos);

  const saved = commit(boundary);

  const prefix = {
    inclusive: [saved],
    exclusive: [],
    expired: [messages["#info"]({ payload: { name: "OutdatedCursor" } })],
    // Same sequence and CID, different event body.
    changed: [commit({ ...boundary, time: "2000-01-01T00:00:00Z" })],
    repeated: [saved, saved],
  } as const;

  const handlers = XrpcServer.handlers<typeof upstream, never>(
    upstream,
    (builder) =>
      builder.handle(subscribeRepos, ({ params }) => {
        if (params.cursor === 0)
          return Stream.make(saved).pipe(
            Stream.concat(Stream.fail(XrpcServer.error("InternalServerError"))),
          );

        return Stream.fromArray([
          ...prefix[policy],
          commit(next),
          commit(tip),
        ]).pipe(
          Stream.concat(Stream.never),
          Stream.ensuring(Deferred.succeed(released, undefined)),
        );
      }),
  );

  const upstreamOrigin = yield* launch(
    XrpcServer.layer(upstream).pipe(Layer.provide(handlers)),
  );

  const sockets = new Connections(upstreamOrigin);
  const database = directory + "/relay.sqlite";
  const relay = yield* startRelay(database, [source], sockets);

  return { relay, source, sockets, database, released, first, second, third };
});

it.each(["inclusive", "exclusive"] as const)(
  "resumes once per commit after a transient error with an %s cursor",
  (policy) =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const { relay, source, sockets, first, second, third } =
            yield* startReplay(policy);

          const events = yield* replay(relay, 3);

          expect(Arr.map(events, (event) => String(event.commit))).toEqual([
            first.commit.cid,
            second.commit.cid,
            third.commit.cid,
          ]);
          expect(sockets.attempts(source.origin)).toEqual(["0", "1"]);
        }),
      ),
    ),
);

it.each(["changed", "repeated"] as const)(
  "disconnects on a %s boundary and keeps the saved upstream cursor and Relay log",
  (policy) =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const stopped = yield* Deferred.make<void>();

          // Socket closure alone can also mean the worker is waiting to retry.
          const logger = Logger.make(({ message }) => {
            if (
              Arr.some(
                Arr.ensure(message),
                (part) => part instanceof RejectedCommit,
              )
            )
              Deferred.doneUnsafe(stopped, Effect.void);
          });

          const { relay, source, sockets, database, released, first } =
            yield* startReplay(policy).pipe(
              Effect.provide(Logger.layer([logger])),
            );

          yield* Deferred.await(released);
          yield* Deferred.await(stopped).pipe(Effect.timeout("2 seconds"));
          expect(sockets.attempts(source.origin)).toEqual(["0", "1"]);

          const checkpoint = yield* RelayStore.use((store) =>
            store.checkpoint(source.origin),
          ).pipe(
            Effect.provide(
              RelayStore.layer([source]).pipe(
                Layer.provide(SqliteClient.layer({ filename: database })),
              ),
            ),
          );

          expect(checkpoint.cursor).toBe(1);
          const [saved] = yield* replay(relay, 1, 1);
          expect(saved?.commit.toString()).toBe(first.commit.cid);
          const future = yield* Effect.flip(replay(relay, 1, 2));
          expect(future).toMatchObject({
            _tag: "XrpcSubscriptionError",
            reason: {
              _tag: "Remote",
              error: { _tag: "Declared", code: "FutureCursor" },
            },
          });
        }),
      ),
    ),
);

it("waits for the verified snapshot head after OutdatedCursor even when the next commit is contiguous", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const { relay, source, sockets, database, first, third } =
          yield* startReplay("expired");

        const events = yield* replay(relay, 2);

        expect(sockets.attempts(source.origin)).toEqual(["0", "1"]);
        expect(
          Arr.map(events, (event) => [event.seq, String(event.commit)]),
        ).toEqual([
          [1, first.commit.cid],
          [2, third.commit.cid],
        ]);
        expect(events[1]?.since).toBe(first.commit.rev);
        expect(events[1]?.ops).toHaveLength(2);

        // The snapshot is already available at upstream 2, but only 3 matches it.
        const published = yield* SqlClient.SqlClient.use(
          (sql) => sql`SELECT upstream_seq FROM relay_event WHERE seq = 2`,
        ).pipe(Effect.provide(SqliteClient.layer({ filename: database })));

        expect(published).toEqual([{ upstream_seq: 3 }]);
      }),
    ),
  ));

it("rejects a wrong signing key and record operations that differ from the signed repo diff", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const source = yield* startPds(directory, "a");
        const written = yield* post(source, "Signed at the PDS");
        const events = yield* replay(source.origin, 1);
        const [event] = events;

        if (event === undefined)
          return yield* Effect.die("Expected a signed event");

        const wrongKey = yield* signingKeypair;

        const wrongSigner = yield* Effect.flip(
          verifyCommit(
            {
              ...source,
              signingKey: wrongKey.did(),
            },
            null,
            event,
          ),
        );

        expect(Predicate.isTagged(wrongSigner, "RelayRejectedCommit")).toBe(
          true,
        );

        const tampered: Commit = {
          ...event,
          ops: Arr.map(event.ops, (op) => ({
            ...op,
            path: PostCollection + "/3jui7kd2z2y2e",
          })),
        };

        expect(
          yield* Effect.flip(verifyCommit(source, null, tampered)),
        ).toMatchObject({
          message: "The event operations do not match the verified repo diff.",
        });

        const relay = yield* startRelay(
          directory + "/relay.sqlite",
          [source],
          new Connections(),
        );

        const [relayed] = yield* replay(relay, 1);
        expect(String(relayed?.commit)).toBe(written.commit.cid);
      }),
    ),
  ));
