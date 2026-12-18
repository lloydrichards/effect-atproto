import { Secp256k1Keypair } from "@atproto/crypto";
import { BunFileSystem, BunHttpServer } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { XrpcClient } from "effect-atproto";
import { PostCollection } from "@repo/domain/Post";
import { subscribeRepos } from "@repo/domain/RepoStream";
import { getTimeline } from "@repo/domain/Timeline";
import {
  Array as Arr,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Redacted,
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
import { AppViewRoutes, ingestion } from "../src/AppView.js";
import { AppViewStore } from "../src/Store.js";

const token = Text.repeat("c", 64);
const Core = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));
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
  const did = "did:plc:" + Text.repeat(label, 24);
  const key = yield* Effect.promise(() => Secp256k1Keypair.create());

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
  sockets?: Array<WebSocket>,
) {
  const store = AppViewStore.layer(relayOrigin).pipe(
    Layer.provide(SqliteClient.layer({ filename: database })),
  );

  const workers = ingestion(relayOrigin).pipe(
    Layer.provide(Core),
    Layer.provide(
      Layer.succeed(Socket.WebSocketConstructor, (url) => {
        cursors.push(new URL(url).searchParams.get("cursor"));
        const socket = new WebSocket(url);
        sockets?.push(socket);

        return socket;
      }),
    ),
  );

  return launch(
    AppViewRoutes.pipe(Layer.provide(workers), Layer.provide(store)),
  );
}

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
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );

  return {
    uri: result.uri,
    cid: result.cid,
    author: source.did,
    text,
    createdAt,
  };
});

const readTimeline = (origin: string, limit?: number) =>
  XrpcClient.use((client) =>
    client.query(getTimeline, {
      origin,
      params: limit === undefined ? {} : { limit },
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
  "indexes both PDSes and resumes the inclusive Relay cursor without duplicate posts",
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
          Layer.provide(Core),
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
            expect(yield* readTimeline(restarted, 1)).toEqual({
              posts: [second],
            });
          }),
        );
        expect(cursors).toEqual(["0", "2"]);

        // Keep the saved sequence but give it the identity of another log's commit.
        yield* SqlClient.SqlClient.use(
          (sql) =>
            sql`UPDATE appview_checkpoint SET commit_cid = 'replacement'`,
        ).pipe(Effect.provide(SqliteClient.layer({ filename: database })));
        yield* post(a, "Published after the checkpoint changed", later);

        const sockets: Array<WebSocket> = [];

        const unchanged = yield* startAppView(
          database,
          relay,
          cursors,
          sockets,
        );

        let socket = Arr.head(sockets);

        while (Option.isNone(socket)) {
          yield* Effect.sleep("25 millis");
          socket = Arr.head(sockets);
        }

        const connection = socket.value;

        if (connection.readyState !== WebSocket.CLOSED)
          yield* Effect.callback<void>((resume) => {
            connection.addEventListener("close", () => resume(Effect.void), {
              once: true,
            });
          });

        expect(yield* readTimeline(unchanged)).toEqual({
          posts: [second, first, third],
        });
      }).pipe(
        Effect.scoped,
        Effect.provide([Core, BunFileSystem.layer]),
        Effect.timeout("15 seconds"),
      ),
    ),
  20_000,
);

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
        Layer.provide([Core, Socket.layerWebSocketConstructorGlobal]),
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

      const next = { seq: 1, commitCid: "commit" };

      yield* sql`CREATE TRIGGER test_insert_failure BEFORE INSERT ON appview_post
        WHEN NEW.text = 'second' BEGIN SELECT RAISE(ABORT, 'test insert failure'); END`;
      const failure = yield* Effect.flip(store.apply(0, next, [first, second]));
      expect(failure._tag).toBe("AppViewStoreError");
      expect(yield* store.checkpoint).toEqual({ seq: 0, commitCid: null });
      expect(yield* store.timeline(30)).toEqual([]);

      yield* sql`DROP TRIGGER test_insert_failure`;
      yield* store.apply(0, next, [first, second]);
      expect(yield* store.checkpoint).toEqual(next);
      expect(yield* store.timeline(30)).toEqual([second, first]);
    }).pipe(
      Effect.provide(
        AppViewStore.layer("http://relay.test").pipe(
          Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
        ),
      ),
    ),
  ));
