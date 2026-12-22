import { signingKeypair } from "../../relay/test/support/signing.js";
import { BunFileSystem, BunHttpServer } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { LexCbor, SignedRepo, XrpcClient } from "effect-atproto";
import {
  deleteRecord,
  getRecord,
  PostCollection,
  putRecord,
} from "@repo/domain/Post";
import { Commit, subscribeRepos } from "@repo/domain/RepoStream";
import { getTimeline } from "@repo/domain/Timeline";
import {
  Array as Arr,
  Context,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Logger,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
  String as Text,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { Socket } from "effect/socket";
import { SqlClient } from "effect/sql";
import { expect, it } from "vitest";
import { createRecord } from "../../pds/src/pds/Contract.js";
import { localSession } from "../../pds/src/pds/LocalSession.js";
import { PdsRepository } from "../../pds/src/pds/Repository.js";
import { PdsRoutes } from "../../pds/src/pds/Routes.js";
import {
  ingestion as relayIngestion,
  RelayRoutes,
} from "../../relay/src/Relay.js";
import { RelayStore } from "../../relay/src/Store.js";
import {
  commit,
  database as relayDatabase,
  follow,
  live,
  messages,
  provider,
  reset,
} from "../../relay/test/support/provider.js";
import { AppViewRoutes, ingestion } from "../src/AppView.js";
import { InvalidCommit } from "../src/Projection.js";
import { AppViewStore } from "../src/Store.js";

const token = Text.repeat("c", 64);
const Core = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

const authorized = Effect.provideService(FetchHttpClient.RequestInit, {
  headers: { authorization: `Bearer ${token}` },
});

const timestamp = "2026-12-17T12:00:00Z";
const later = "2026-12-17T07:30:00-05:00";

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

function startAppView(
  database: string,
  relayOrigin: string,
  cursors: Array<string | null>,
  sockets?: Array<ReturnType<typeof Socket.WebSocketConstructor.Service>>,
) {
  const store = AppViewStore.layer(relayOrigin).pipe(
    Layer.provide(SqliteClient.layer({ filename: database })),
  );

  const workers = ingestion(relayOrigin).pipe(
    Layer.provide(Core),
    Layer.provide(
      Layer.effect(
        Socket.WebSocketConstructor,
        Effect.map(Socket.WebSocketConstructor, (open) => (url: string) => {
          cursors.push(new URL(url).searchParams.get("cursor"));
          const socket = open(url);
          sockets?.push(socket);

          return socket;
        }),
      ).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal)),
    ),
  );

  return launch(
    AppViewRoutes.pipe(Layer.provide(workers), Layer.provide(store)),
  );
}

const waitForDisconnect = Effect.fnUntraced(function* (
  sockets: Array<ReturnType<typeof Socket.WebSocketConstructor.Service>>,
) {
  let socket = Arr.head(sockets);

  while (Option.isNone(socket)) {
    yield* Effect.sleep("25 millis");
    socket = Arr.head(sockets);
  }

  const connection = socket.value;

  if (connection.readyState !== 3)
    yield* Effect.callback<void>((resume) => {
      connection.addEventListener("close", () => resume(Effect.void), {
        once: true,
      });
    });
});

const resumeReplacedLog = Effect.fnUntraced(function* (
  database: string,
  relay: string,
  cursors: Array<string | null>,
) {
  const stopped = yield* Deferred.make<void>();

  const sockets: Array<ReturnType<typeof Socket.WebSocketConstructor.Service>> =
    [];

  const logger = Logger.make(({ message }) => {
    if (Arr.some(Arr.ensure(message), (part) => part instanceof InvalidCommit))
      Deferred.doneUnsafe(stopped, Effect.void);
  });

  const view = yield* startAppView(database, relay, cursors, sockets).pipe(
    Effect.provide(Logger.layer([logger])),
  );

  yield* waitForDisconnect(sockets);
  yield* Deferred.await(stopped).pipe(Effect.timeout("2 seconds"));
  expect(sockets).toHaveLength(1);

  return view;
});

const post = Effect.fn("Test.post")(function* (
  source: { readonly did: string; readonly origin: string },
  text: string,
  createdAt: string,
) {
  const xrpc = yield* XrpcClient;

  const result = yield* xrpc
    .procedure(createRecord, {
      origin: source.origin,
      input: {
        repo: source.did,
        collection: PostCollection,
        record: { $type: PostCollection, text, createdAt },
      },
    })
    .pipe(authorized);

  return {
    uri: result.uri,
    cid: result.cid,
    author: source.did,
    text,
    createdAt,
  };
});

const readTimeline = (
  origin: string,
  params: { readonly limit?: number; readonly cursor?: string } = {},
) =>
  XrpcClient.use((client) =>
    client.query(getTimeline, {
      origin,
      params,
    }),
  );

const waitForPosts = Effect.fn("Test.waitForPosts")(function* (
  origin: string,
  count: number,
) {
  let timeline = yield* readTimeline(origin);

  while (timeline.posts.length < count) {
    yield* Effect.sleep("25 millis");
    timeline = yield* readTimeline(origin);
  }

  return timeline.posts;
});

it(
  "replays creates, edits, and deletes from both PDSes across restarts and a fresh index",
  () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const a = yield* startPds(directory, "a");
        const b = yield* startPds(directory, "b");
        const sources = [a, b];

        const relayStore = RelayStore.layer(sources).pipe(
          Layer.provide(
            SqliteClient.layer({ filename: directory + "/relay.sqlite" }),
          ),
        );

        const workers = relayIngestion(sources).pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(Socket.layerWebSocketConstructorGlobal),
        );

        const relay = yield* launch(
          RelayRoutes.pipe(Layer.provide(workers), Layer.provide(relayStore)),
        );

        const database = directory + "/appview.sqlite";
        const cursors: Array<string | null> = [];

        const { first, second } = yield* Effect.scoped(
          Effect.gen(function* () {
            const appview = yield* startAppView(database, relay, cursors);
            const first = yield* post(a, "First from A", timestamp);
            const second = yield* post(b, "First from B", later);
            expect(yield* waitForPosts(appview, 2)).toEqual([second, first]);
            expect(cursors).toEqual(["0"]);

            return { first, second };
          }),
        );

        const third = yield* post(
          b,
          "Published while the AppView is down",
          timestamp,
        );

        const replay = yield* XrpcClient.use((client) =>
          client
            .subscribe(subscribeRepos, { origin: relay, params: { cursor: 2 } })
            .pipe(
              Stream.take(2),
              Stream.map((message) =>
                Predicate.isTagged(message, "#commit")
                  ? message.payload.seq
                  : undefined,
              ),
              Stream.runCollect,
            ),
        ).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));

        expect(replay).toEqual([2, 3]);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const restarted = yield* startAppView(database, relay, cursors);
            expect(yield* waitForPosts(restarted, 3)).toEqual([
              second,
              first,
              third,
            ]);
            const page = yield* readTimeline(restarted, { limit: 1 });

            expect(page.posts).toEqual([second]);
            expect(page.cursor).toEqual(expect.any(String));
          }),
        );
        expect(cursors).toEqual(["0", "2"]);

        const client = yield* XrpcClient;

        const firstTarget = {
          repo: a.did,
          collection: PostCollection,
          rkey: Text.slice(
            first.uri,
            `at://${a.did}/${PostCollection}/`.length,
          ),
          swapRecord: first.cid,
        };

        const thirdTarget = {
          repo: b.did,
          collection: PostCollection,
          rkey: Text.slice(
            third.uri,
            `at://${b.did}/${PostCollection}/`.length,
          ),
          swapRecord: third.cid,
        };

        const text = "Edited while AppView was down";

        const edit = yield* client
          .procedure(putRecord, {
            origin: a.origin,
            input: {
              ...firstTarget,
              record: {
                $type: PostCollection,
                text,
                createdAt: first.createdAt,
              },
            },
          })
          .pipe(authorized);

        const stale = yield* client
          .procedure(deleteRecord, { origin: a.origin, input: firstTarget })
          .pipe(authorized, Effect.flip);

        expect(stale).toHaveProperty("reason.code", "InvalidSwap");

        const foreign = yield* client
          .procedure(deleteRecord, { origin: a.origin, input: thirdTarget })
          .pipe(authorized, Effect.flip);

        expect(foreign).toHaveProperty("reason.code", "Forbidden");

        yield* client
          .procedure(deleteRecord, { origin: b.origin, input: thirdTarget })
          .pipe(authorized);

        const absent = yield* client
          .query(getRecord, {
            origin: b.origin,
            params: {
              repo: thirdTarget.repo,
              collection: thirdTarget.collection,
              rkey: thirdTarget.rkey,
            },
          })
          .pipe(Effect.flip);

        expect(absent).toHaveProperty("reason.code", "RecordNotFound");

        const expected = [second, { ...first, cid: edit.cid, text }];

        for (const path of [database, directory + "/rebuilt.sqlite"]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const view = yield* startAppView(path, relay, []);
              let page = yield* readTimeline(view);

              while (
                page.posts.length !== expected.length ||
                !Arr.some(page.posts, (post) => post.cid === edit.cid)
              ) {
                yield* Effect.sleep("25 millis");
                page = yield* readTimeline(view);
              }

              expect(page.posts).toEqual(expected);
            }),
          );
        }

        // Keep the saved sequence but give it the identity of another log's commit.
        yield* SqlClient.SqlClient.use(
          (sql) =>
            sql`UPDATE appview_checkpoint SET commit_cid = 'replacement'`,
        ).pipe(Effect.provide(SqliteClient.layer({ filename: database })));
        yield* post(a, "Published after the checkpoint changed", later);

        const unchanged = yield* resumeReplacedLog(database, relay, cursors);

        expect(yield* readTimeline(unchanged)).toEqual({ posts: expected });
      }).pipe(
        Effect.scoped,
        Effect.provide([Core, BunFileSystem.layer]),
        Effect.timeout("15 seconds"),
      ),
    ),
  20_000,
);

it("paginates by exact creation time and URI across concurrent inserts", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const origin = yield* launch(AppViewRoutes);
      const store = yield* AppViewStore;
      const did = "did:plc:" + Text.repeat("a", 24);

      const entry = (key: string, createdAt: string) => ({
        uri: `at://${did}/${PostCollection}/${key}`,
        cid: key,
        author: did,
        text: key,
        createdAt,
      });

      const first = entry("a", "2026-12-17T12:00:00.0009Z");
      const second = entry("b", "2026-12-17T07:00:00.00090-05:00");
      const third = entry("c", "2026-12-17T12:00:00.0008Z");

      yield* store.apply(
        0,
        { seq: 1, commitCid: "one" },
        { did, posts: [third, second, first] },
      );

      const page = yield* readTimeline(origin, { limit: 1 });

      expect(page.posts).toEqual([first]);

      if (page.cursor === undefined)
        return yield* Effect.die("Expected a cursor");

      const newer = entry("new", "2026-12-17T12:00:01Z");

      yield* store.apply(
        1,
        { seq: 2, commitCid: "two" },
        { did, posts: [newer] },
      );

      const next = yield* readTimeline(origin, {
        limit: 1,
        cursor: page.cursor,
      });

      expect(next.posts).toEqual([second]);

      if (next.cursor === undefined)
        return yield* Effect.die("Expected a cursor");

      expect(
        yield* readTimeline(origin, { limit: 1, cursor: next.cursor }),
      ).toEqual({
        posts: [third],
      });
      expect(yield* readTimeline(origin)).toEqual({
        posts: [newer, first, second, third],
      });

      const error = yield* readTimeline(origin, { cursor: "invalid!" }).pipe(
        Effect.flip,
      );

      expect(error._tag).toBe("XrpcRemoteError");
      expect(error).toHaveProperty("status", 400);
      expect(error).toHaveProperty("reason._tag", "Declared");
      expect(error).toHaveProperty("reason.code", "InvalidCursor");
    }).pipe(
      Effect.scoped,
      Effect.provide([
        Core,
        AppViewStore.layer("http://relay.example").pipe(
          Layer.provide(SqliteClient.layer({ filename: ":memory:" })),
        ),
      ]),
      Effect.timeout("5 seconds"),
    ),
  ));

it("indexes posts that the Relay recovered from a pruned upstream stream", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const directory = yield* FileSystem.FileSystem.use((fs) =>
        fs.makeTempDirectoryScoped(),
      );

      const source = yield* startPds(directory, "a");

      const missing = yield* post(
        source,
        "Pruned from the firehose",
        timestamp,
      );

      const tip = yield* post(source, "Current upstream head", later);

      yield* SqlClient.SqlClient.use(
        (sql) => sql`DELETE FROM pds_repo_event WHERE seq = 1`,
      ).pipe(
        Effect.provide(
          SqliteClient.layer({ filename: directory + "/pds-a.sqlite" }),
        ),
      );

      const store = RelayStore.layer([source]).pipe(
        Layer.provide(
          SqliteClient.layer({ filename: directory + "/relay.sqlite" }),
        ),
      );

      const worker = relayIngestion([source]).pipe(
        Layer.provide([
          FetchHttpClient.layer,
          Socket.layerWebSocketConstructorGlobal,
        ]),
      );

      const relay = yield* launch(
        RelayRoutes.pipe(Layer.provide(worker), Layer.provide(store)),
      );

      const events = yield* XrpcClient.use((client) =>
        client
          .subscribe(subscribeRepos, { origin: relay, params: { cursor: 0 } })
          .pipe(Stream.take(1), Stream.runCollect),
      ).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));

      const [recovered] = events;

      if (!Predicate.isTagged(recovered, "#commit"))
        return yield* Effect.die("Expected a recovered commit.");

      expect(recovered.payload.since).toBeNull();
      expect(recovered.payload).not.toHaveProperty("prevData");

      const appview = yield* startAppView(
        directory + "/appview.sqlite",
        relay,
        [],
      );

      expect(yield* waitForPosts(appview, 2)).toEqual([tip, missing]);
    }).pipe(
      Effect.scoped,
      Effect.provide([Core, BunFileSystem.layer]),
      Effect.timeout("8 seconds"),
    ),
  ));

it("rolls back both the posts and Relay cursor when a commit fails partway through indexing", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* AppViewStore;
      const sql = yield* SqlClient.SqlClient;
      const author = "did:plc:" + Text.repeat("a", 24);

      const first = {
        uri: `at://${author}/${PostCollection}/first`,
        cid: "first",
        author,
        text: "first",
        createdAt: timestamp,
      };

      const second = {
        ...first,
        uri: `at://${author}/${PostCollection}/second`,
        text: "second",
        createdAt: "2026-12-17T07:00:00.0009-05:00",
      };

      const old = { ...first, uri: `at://${author}/${PostCollection}/old` };
      const current = { seq: 1, commitCid: "current" };
      const next = { seq: 2, commitCid: "commit" };

      yield* store.apply(0, current, { did: old.author, posts: [old] });

      yield* sql`CREATE TRIGGER test_insert_failure BEFORE INSERT ON appview_post
        WHEN NEW.text = 'second' BEGIN SELECT RAISE(ABORT, 'test insert failure'); END`;

      const failure = yield* Effect.flip(
        store.apply(1, next, {
          did: old.author,
          posts: [first, second],
          deleted: [old.uri],
        }),
      );

      expect(failure._tag).toBe("AppViewStoreError");
      expect(yield* store.checkpoint).toEqual(current);
      expect(yield* store.timeline(30)).toEqual({ posts: [old] });

      yield* sql`DROP TRIGGER test_insert_failure`;
      yield* store.apply(1, next, {
        did: old.author,
        posts: [first, second],
        deleted: [old.uri],
      });
      expect(yield* store.checkpoint).toEqual(next);
      expect(yield* store.timeline(30)).toEqual({ posts: [second, first] });
    }).pipe(
      Effect.provide(
        AppViewStore.layer("http://relay.test").pipe(
          Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
        ),
      ),
    ),
  ));

const source = {
  origin: "https://publisher.test",
  did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
} as const;

const firstKey = "3jui7kd2z2y2e";
const secondKey = "3jui7kd2z2y2f";
const basePost = { $type: PostCollection, text: "Hello", createdAt: timestamp };

const commitEvent = (write: SignedRepo.StagedWrite, seq: number): Commit => ({
  ...write.diff,
  seq,
  time: timestamp,
  rebase: false,
  tooBig: false,
  blobs: [],
});

const append = Effect.fnUntraced(function* (
  write: SignedRepo.StagedWrite,
  seq: number,
  event = commitEvent(write, seq),
) {
  const store = yield* RelayStore;
  const repositories = yield* SignedRepo.Repository;
  const body = yield* Schema.encodeEffect(LexCbor.from(Commit))(event);

  yield* store.append(source, seq - 1, yield* store.head(source.did), {
    cursor: seq,
    snapshot: write.snapshot,
    body,
  });

  return yield* repositories.open(source.did, write.snapshot);
});

const readCheckpoint = (database: string, relay: string) =>
  AppViewStore.use((store) => store.checkpoint).pipe(
    Effect.provide(
      AppViewStore.layer(relay).pipe(
        Layer.provide(SqliteClient.layer({ filename: database })),
      ),
    ),
  );

const replayServices = Layer.mergeAll(
  Core,
  BunFileSystem.layer,
  SignedRepo.Repository.layer,
  RelayStore.layer([source]).pipe(
    Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
  ),
);

it("stops if the Relay replays the saved commit at a different sequence", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const directory = yield* FileSystem.FileSystem.use((fs) =>
        fs.makeTempDirectoryScoped(),
      );

      const database = directory + "/index.sqlite";
      const relay = yield* launch(RelayRoutes);
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKeypair;
      const empty = yield* repositories.open(source.did, null);

      const first = yield* empty.stageCreate(
        key,
        PostCollection,
        firstKey,
        basePost,
      );

      yield* append(first, 1);
      const cursors: Array<string | null> = [];

      const posts = yield* Effect.scoped(
        Effect.gen(function* () {
          const view = yield* startAppView(database, relay, cursors);

          return yield* waitForPosts(view, 1);
        }),
      );

      // Simulate a replacement log with the same commit CID at sequence 2.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE relay_event SET seq = 2 WHERE seq = 1`;
      const resumed = yield* resumeReplacedLog(database, relay, cursors);

      expect(cursors).toEqual(["0", "1"]);
      expect(yield* readTimeline(resumed)).toEqual({ posts });
      expect(yield* readCheckpoint(database, relay)).toEqual({
        seq: 1,
        commitCid: first.diff.commit.toString(),
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(replayServices),
      Effect.timeout("8 seconds"),
    ),
  ));

it("projects rich signed posts, retires hidden edits and resumes at the next commit", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const directory = yield* FileSystem.FileSystem.use((fs) =>
        fs.makeTempDirectoryScoped(),
      );

      const database = directory + "/rich.sqlite";
      const relay = yield* launch(RelayRoutes);
      const repositories = yield* SignedRepo.Repository;
      const key = yield* signingKeypair;
      const initial = yield* repositories.open(source.did, null);

      // The repository's LexMap type omits bigint, but its CBOR writer signs it.
      const extension = { caption: "unrecognized" };
      Reflect.set(extension, "max", 9223372036854775807n);
      Reflect.set(extension, "min", -9223372036854775808n);

      const rich = yield* initial.stageCreate(key, PostCollection, firstKey, {
        ...basePost,
        langs: ["en"],
        facets: [
          {
            index: { byteStart: 0, byteEnd: 5 },
            features: [{ $type: "app.bsky.richtext.facet#tag", tag: "hello" }],
          },
        ],
        embed: {
          $type: "com.example.future",
          data: extension,
        },
      });

      const first = yield* append(rich, 1);

      const reply = yield* first.stageCreate(key, PostCollection, secondKey, {
        ...basePost,
        text: "Reply",
        createdAt: later,
        reply: {
          root: {
            uri: `at://${source.did}/${PostCollection}/${firstKey}`,
            cid: rich.recordCid.toString(),
          },
          parent: {
            uri: `at://${source.did}/${PostCollection}/${firstKey}`,
            cid: rich.recordCid.toString(),
          },
        },
      });

      const second = yield* append(reply, 2);
      const cursors: Array<string | null> = [];
      yield* Effect.scoped(
        Effect.gen(function* () {
          const view = yield* startAppView(database, relay, cursors);
          const posts = yield* waitForPosts(view, 2);
          expect(Arr.map(posts, (post) => post.text)).toEqual([
            "Reply",
            "Hello",
          ]);
          expect(posts[1]?.cid).toBe(rich.recordCid.toString());
        }),
      );

      const third = yield* append(
        yield* second.stageUpdate(key, PostCollection, firstKey, {
          ...basePost,
          text: 42,
        }),
        3,
      );

      const fourth = yield* append(
        yield* third.stageUpdate(key, PostCollection, secondKey, {
          ...basePost,
          labels: {
            $type: "com.atproto.label.defs#selfLabels",
            values: [{ val: "porn" }],
          },
        }),
        4,
      );

      const visible = yield* append(
        yield* fourth.stageCreate(
          key,
          PostCollection,
          "3jui7kd2z2y2i",
          basePost,
        ),
        5,
      );

      const hidden = yield* append(
        yield* visible.stageUpdate(key, PostCollection, "3jui7kd2z2y2i", {
          ...basePost,
          text: "",
          embed: {
            $type: "app.bsky.embed.external",
            external: {
              uri: "https://example.org/",
              title: "External",
              description: "",
            },
          },
        }),
        6,
      );

      const last = yield* hidden.stageCreate(
        key,
        PostCollection,
        "3jui7kd2z2y2g",
        { ...basePost, text: "Still indexing" },
      );

      const tip = yield* append(last, 7);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const view = yield* startAppView(database, relay, cursors);
          let page = yield* readTimeline(view);

          while (
            !Arr.some(
              page.posts,
              (post) => post.cid === last.recordCid.toString(),
            )
          ) {
            yield* Effect.sleep("25 millis");
            page = yield* readTimeline(view);
          }

          expect(Arr.map(page.posts, (post) => post.text)).toEqual([
            "Still indexing",
          ]);
        }),
      );
      const resumed = yield* startAppView(database, relay, cursors);

      const final = yield* tip.stageCreate(
        key,
        PostCollection,
        "3jui7kd2z2y2h",
        { ...basePost, text: "After restart", createdAt: later },
      );

      yield* append(final, 8);
      expect(
        Arr.map(yield* waitForPosts(resumed, 2), (post) => post.text),
      ).toEqual(["After restart", "Still indexing"]);
      expect(cursors).toEqual(["0", "2", "7"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(replayServices),
      Effect.timeout("8 seconds"),
    ),
  ));

it.each(["mismatched root", "missing block"])(
  "preserves the timeline and checkpoint after a %s",
  (fault) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const repositories = yield* SignedRepo.Repository;
        const key = yield* signingKeypair;
        const empty = yield* repositories.open(source.did, null);

        const first = yield* empty.stageCreate(
          key,
          PostCollection,
          firstKey,
          basePost,
        );

        const head = yield* repositories.open(source.did, first.snapshot);

        const other = yield* head.stageCreate(key, PostCollection, secondKey, {
          ...basePost,
          text: "other",
        });

        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const database = directory + "/index.sqlite";
        const relay = yield* launch(RelayRoutes);

        const sockets: Array<
          ReturnType<typeof Socket.WebSocketConstructor.Service>
        > = [];

        yield* append(first, 1);
        const view = yield* startAppView(database, relay, [], sockets);
        const posts = yield* waitForPosts(view, 1);
        expect(posts[0]?.cid).toBe(first.recordCid.toString());

        const event = commitEvent(other, 2);
        yield* append(
          other,
          2,
          fault === "mismatched root"
            ? { ...event, commit: first.diff.commit }
            : {
                ...event,
                ops: [
                  {
                    action: "create",
                    path: `${PostCollection}/${secondKey}`,
                    cid: first.recordCid,
                  },
                ],
              },
        );
        yield* waitForDisconnect(sockets);
        expect(yield* readTimeline(view)).toEqual({ posts });

        expect(yield* readCheckpoint(database, relay)).toEqual({
          seq: 1,
          commitCid: first.diff.commit.toString(),
        });
      }).pipe(
        Effect.scoped,
        Effect.provide(replayServices),
        Effect.timeout("8 seconds"),
      ),
    ),
);

// https://atproto.com/specs/sync — provider status and signed repository state.
const account = (seq: number, active: boolean, status?: string) => {
  const payload = { did: source.did, seq, active, time: timestamp };

  return messages["#account"]({
    payload: status === undefined ? payload : { ...payload, status },
  });
};

const waitForIndex = Effect.fnUntraced(function* (
  database: string,
  relay: string,
  seq: number,
) {
  let checkpoint = yield* readCheckpoint(database, relay);

  while (checkpoint.seq < seq) {
    yield* Effect.sleep("25 millis");
    checkpoint = yield* readCheckpoint(database, relay);
  }

  expect(checkpoint.seq).toBe(seq);

  return checkpoint;
});

it.each(["changed", "unchanged", "quiet"] as const)(
  "hides inactive posts across restart and restores the verified %s head after reactivation",
  (scenario) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const database = directory + "/index.sqlite";
        const repositories = yield* SignedRepo.Repository;
        const key = yield* signingKeypair;
        const empty = yield* repositories.open(source.did, null);

        const first = yield* empty.stageCreate(
          key,
          PostCollection,
          firstKey,
          basePost,
        );

        const repo = yield* repositories.open(source.did, first.snapshot);

        const updated = yield* repo.stageUpdate(key, PostCollection, firstKey, {
          ...basePost,
          text: "Reconciled edit",
        });

        const tip = scenario === "changed" ? updated : first;
        const sync = yield* reset(tip, 5);
        const suspended = account(2, false, "deactivated");
        const confirm = yield* Deferred.make<void>();

        const host = yield* provider((cursor) => {
          if (cursor === 0) return live(commit(first, 1), suspended);

          return Stream.make(
            suspended,
            commit(updated, 3),
            account(4, true),
          ).pipe(
            Stream.concat(
              Stream.fromEffect(Deferred.await(confirm)).pipe(
                Stream.map(() => sync),
              ),
            ),
            Stream.concat(Stream.never),
          );
        });

        const binding = {
          did: source.did,
          origin: host.origin,
          signingKey: key.did(),
        };

        const cursors: Array<string | null> = [];
        let downloads = 0;

        const transport = () => {
          downloads++;

          return Effect.succeed(
            new Response(new Uint8Array(tip.snapshot), {
              headers: { "content-type": "application/vnd.ipld.car" },
            }),
          );
        };

        yield* Effect.gen(function* () {
          const relay = yield* launch(RelayRoutes);
          const store = yield* RelayStore;

          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* follow(binding, transport);

              const view = yield* startAppView(database, relay, cursors);
              const saved = yield* waitForIndex(database, relay, 2);

              expect(saved.commitCid).toBeNull();
              expect(saved.boundary).toBeInstanceOf(Uint8Array);
              expect(yield* readTimeline(view)).toEqual({ posts: [] });
              expect((yield* store.head(source.did)).inactive).toBe(1);
            }),
          );

          yield* follow(binding, transport);

          const view = yield* startAppView(database, relay, cursors);
          yield* waitForIndex(database, relay, 3);
          expect((yield* store.checkpoint(host.origin)).cursor).toBe(4);
          expect((yield* store.head(source.did)).snapshot).toEqual(
            first.snapshot,
          );
          expect(yield* readTimeline(view)).toEqual({ posts: [] });

          if (scenario !== "quiet") yield* Deferred.succeed(confirm, undefined);
          yield* waitForIndex(database, relay, 4);

          const timeline = yield* readTimeline(view);

          expect(Arr.map(timeline.posts, (post) => post.text)).toEqual([
            scenario === "changed" ? "Reconciled edit" : basePost.text,
          ]);
          expect(host.cursors).toEqual([0, 2]);
          expect(cursors).toEqual(["0", "2"]);
          expect(downloads).toBe(1);
          expect((yield* store.head(source.did)).needsSnapshot).toBe(0);
        }).pipe(Effect.scoped, Effect.provide(relayDatabase(binding)));
      }).pipe(
        Effect.scoped,
        Effect.provide([
          Core,
          BunFileSystem.layer,
          SignedRepo.Repository.layer,
        ]),
        Effect.timeout("8 seconds"),
      ),
    ),
);

it("ignores info before a replay and rejects a replaced account boundary at the saved sequence", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const directory = yield* FileSystem.FileSystem.use((fs) =>
        fs.makeTempDirectoryScoped(),
      );

      const database = directory + "/index.sqlite";
      const cursors: Array<string | null> = [];
      const suspended = account(1, false, "deactivated");
      const info = messages["#info"]({ payload: { name: "Notice" } });

      const relay = yield* provider((cursor) => {
        if (cursor === 0) return live(suspended);

        if (cursor === 1)
          return live(info, suspended, account(2, false, "takendown"));

        return live(info, account(2, false, "deleted"), account(3, true));
      });

      for (const seq of [1, 2]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* startAppView(database, relay.origin, cursors);
            yield* waitForIndex(database, relay.origin, seq);
          }),
        );
      }

      const saved = yield* readCheckpoint(database, relay.origin);
      yield* resumeReplacedLog(database, relay.origin, cursors);
      expect(cursors).toEqual(["0", "1", "2"]);
      expect(yield* readCheckpoint(database, relay.origin)).toEqual(saved);
    }).pipe(
      Effect.scoped,
      Effect.provide([Core, BunFileSystem.layer]),
      Effect.timeout("8 seconds"),
    ),
  ));

it("rolls back an account checkpoint when hiding posts fails and preserves other authors", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* AppViewStore;
      const sql = yield* SqlClient.SqlClient;
      const did = source.did;

      const post = {
        uri: `at://${did}/${PostCollection}/${firstKey}`,
        author: did,
        text: "hidden",
        cid: "one",
        createdAt: later,
      };

      const peer = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";

      const visible = {
        uri: `at://${peer}/${PostCollection}/${secondKey}`,
        author: peer,
        text: "visible",
        cid: "two",
        createdAt: timestamp,
      };

      const before = { seq: 2, commitCid: "two" };
      const next = { seq: 3, commitCid: null, boundary: new Uint8Array([3]) };

      yield* store.apply(
        0,
        { seq: 1, commitCid: "one" },
        { did, posts: [post] },
      );
      yield* store.apply(1, before, { did: peer, posts: [visible] });
      yield* sql`CREATE TRIGGER fail_status BEFORE INSERT ON appview_hidden
      BEGIN SELECT RAISE(ABORT, 'write failed'); END`;

      const failure = yield* Effect.flip(
        store.apply(2, next, { did, active: false }),
      );

      expect(failure._tag).toBe("AppViewStoreError");
      expect(yield* store.checkpoint).toEqual(before);
      expect(yield* store.timeline(30)).toEqual({ posts: [post, visible] });

      yield* sql`DROP TRIGGER fail_status`;
      yield* store.apply(2, next, { did, active: false });
      expect(yield* store.checkpoint).toEqual(next);
      expect(yield* store.timeline(1)).toEqual({ posts: [visible] });
    }).pipe(
      Effect.provide(
        AppViewStore.layer("http://relay.test").pipe(
          Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
        ),
      ),
    ),
  ));
