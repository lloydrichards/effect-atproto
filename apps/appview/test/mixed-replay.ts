/**
 * Run by the disposable Node PDS fixture through bun run test:interop.
 * https://atproto.com/specs/sync — cursors belong to the emitting service.
 */
import { decodeEventTip } from "../../../infra/RepoEventRows.js";
import assert from "node:assert/strict";
import { BunFileSystem, BunRuntime, BunStdio } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import {
  Repo,
  SignedRepo,
  Sync,
  Syntax,
  XrpcClient,
} from "@effect-atproto/core";
import { FeedPost, PostCollection, putRecord } from "@repo/domain/Post";
import { getRepo } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Effect,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
  Stdio,
  String as Text,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { SqlClient } from "effect/sql";
import { ingestion, RelayRoutes } from "../../relay/src/Relay.js";
import { RelayStore } from "../../relay/src/Store.js";
import type { RelaySource } from "../../relay/src/Verify.js";
import {
  authorized,
  launch,
  startPds,
} from "../../relay/test/support/server.js";
import {
  Core,
  post,
  waitForIndex,
  readTimeline,
  startAppView,
} from "./support/stack.js";

const fixture = Schema.fromJsonString(
  Schema.Struct({
    origin: Schema.String,
    did: Syntax.Did,
    signingKey: Schema.String,
    accessJwt: Schema.RedactedFromValue(Schema.String),
  }),
);

const stockPosts: Repo.Endpoints<typeof FeedPost> = Repo.endpoints(FeedPost);

const readHead = Effect.fnUntraced(function* (
  source: RelaySource,
  bytes: Uint8Array,
) {
  const repositories = yield* SignedRepo.Repository;
  const { head } = yield* repositories.open(source.did, Option.some(bytes));

  assert.ok(Option.isSome(head));

  return {
    did: source.did,
    cid: head.value.cid.toString(),
    rev: head.value.rev,
  };
});

const exportedHead = Effect.fnUntraced(function* (source: RelaySource) {
  const xrpc = yield* XrpcClient.Client;
  const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(source.did);

  const download = yield* xrpc.query(getRepo, {
    origin: source.origin,
    params: { did },
  });

  const bytes = yield* Stream.mkUint8Array(download.body);

  return yield* readHead(source, bytes);
});

const firstSequence = Effect.fnUntraced(function* (
  origin: string,
  cursor: number,
) {
  const client = yield* XrpcClient.Client;

  const frame = yield* client
    .subscribe(Sync.subscribeRepos, {
      origin,
      params: { cursor },
    })
    .pipe(Stream.runHead);

  assert.ok(Option.isSome(frame));
  assert.ok(!Predicate.isTagged(frame.value, "#info"));

  return frame.value.payload.seq;
});

const observe = Effect.fn("MixedReplay.observe")(function* (
  sources: ReadonlyArray<RelaySource>,
  directory: string,
  port: number = 0,
) {
  const upstream = new Map<string, string>();
  const cursors: Array<string> = [];

  const openSocket = yield* Socket.WebSocketConstructor;

  const connections = Layer.succeed(Socket.WebSocketConstructor, (url) => {
    const request = new URL(url);

    const cursor = request.searchParams.get("cursor");
    assert.ok(cursor !== null, "Relay must subscribe with a cursor");
    upstream.set(request.host, cursor);

    return openSocket(url);
  });

  const workers = ingestion(sources).pipe(
    Layer.provide([FetchHttpClient.layer, connections]),
  );

  const origin = yield* launch(RelayRoutes.pipe(Layer.provide(workers)), port);
  const index = directory + "-index.sqlite";
  const view = yield* startAppView(index, origin, cursors);
  const store = yield* RelayStore;
  const expected = yield* Effect.forEach(sources, exportedHead);

  const heads = yield* Effect.forEach(
    sources,
    Effect.fnUntraced(function* (source, i) {
      while (true) {
        const { snapshot } = yield* store.head(source.did);

        if (snapshot) {
          const saved = yield* readHead(source, snapshot);

          if (saved.cid === expected[i]?.cid) return saved;
        }

        yield* Effect.sleep("25 millis");
      }
    }),
  );

  assert.deepEqual(heads, expected);

  const checkpoints = yield* Effect.forEach(sources, (source) =>
    store.checkpoint(source.origin).pipe(Effect.map((saved) => saved.cursor)),
  );

  // All three heads are current. Wait until the index commits the Relay tip.
  const sql = yield* SqlClient.SqlClient;

  const [tip] = yield* sql`SELECT MAX(seq) AS seq FROM relay_event`.pipe(
    Effect.flatMap(decodeEventTip),
  );

  const checkpoint = yield* waitForIndex(index, origin, tip.seq);
  const timeline = yield* readTimeline(view);

  return {
    port: Number(new URL(origin).port),
    heads,
    checkpoints,
    posts: timeline.posts,
    seq: checkpoint.seq,
    requested: Arr.map(sources, (source) =>
      upstream.get(new URL(source.origin).host),
    ),
    cursors,
  };
}, Effect.scoped);

const run = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const input = yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString);
  const { accessJwt, ...stock } = yield* Schema.decodeEffect(fixture)(input);
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();
  const a = yield* startPds(directory, "a");
  const b = yield* startPds(directory, "b");
  const sources = [stock, a, b];

  const open = Effect.fnUntraced(function* (name: string, port: number = 0) {
    const path = directory + "/" + name;

    const services = yield* Layer.build(
      RelayStore.layer(sources).pipe(
        Layer.provideMerge(
          SqliteClient.layer({ filename: path + "-relay.sqlite" }),
        ),
      ),
    );

    return yield* observe(sources, path, port).pipe(Effect.provide(services));
  }, Effect.scoped);

  const xrpc = yield* XrpcClient.Client;
  const origin = stock.origin;
  const target = { repo: stock.did, collection: PostCollection } as const;
  const rkey = yield* Schema.decodeEffect(Syntax.Tid)("3lt72uct3d22a");
  const other = yield* Schema.decodeEffect(Syntax.Tid)("3lt72uct3d22b");

  const auth = Effect.provideService(FetchHttpClient.RequestInit, {
    headers: { authorization: "Bearer " + Redacted.value(accessJwt) },
  });

  const rich = {
    $type: PostCollection,
    text: "Hello from the stock PDS",
    langs: ["en"],
    facets: [
      {
        index: { byteStart: 0, byteEnd: 5 },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: "https://example.com/",
          },
        ],
      },
    ],
    createdAt: "2026-12-17T12:00:03Z",
  } as const;

  const created = yield* xrpc
    .procedure(stockPosts.createRecord, {
      origin,
      input: { ...target, rkey, record: rich },
    })
    .pipe(auth);

  const stored = yield* xrpc.query(stockPosts.getRecord, {
    origin,
    params: { ...target, rkey },
  });

  assert.deepEqual(stored.value, rich);

  const temporary = yield* xrpc
    .procedure(stockPosts.createRecord, {
      origin,
      input: {
        ...target,
        rkey: other,
        record: {
          ...rich,
          text: "Hello before deletion",
          createdAt: "2026-12-17T12:00:02Z",
        },
      },
    })
    .pipe(auth);

  const pages = yield* Repo.streamRecords(stockPosts.listRecords, {
    origin,
    params: { ...target, limit: 1 },
  }).pipe(Stream.runCollect);

  assert.deepEqual(
    Arr.map(pages, (record) => record.cid),
    [temporary.cid, created.cid],
  );

  // Distinct cursors expose accidental reuse across the demo subscriptions.
  const initial = yield* post(a, "First from A", "2026-12-17T12:00:00Z");
  const text = "Edited on A before shutdown";

  const update = yield* xrpc
    .procedure(putRecord, {
      origin: a.origin,
      input: {
        repo: a.did,
        collection: PostCollection,
        rkey: Text.slice(
          initial.uri,
          `at://${a.did}/${PostCollection}/`.length,
        ),
        swapRecord: initial.cid,
        record: { $type: PostCollection, text, createdAt: initial.createdAt },
      },
    })
    .pipe(authorized);

  const first = { ...initial, text, cid: update.cid };
  const second = yield* post(b, "First from B", "2026-12-17T12:00:01Z");
  const before = yield* open("resume");

  assert.deepEqual(
    Arr.map(before.posts, (row) => row.cid),
    [created.cid, temporary.cid, second.cid, first.cid],
  );
  assert.deepEqual(before.requested, ["0", "0", "0"]);
  assert.equal(Arr.dedupe(before.checkpoints).length, sources.length);

  // Closing the scope stops both consumers and all sockets before the writes.
  const edit = { ...rich, text: "Hello after restart" };

  const edited = yield* xrpc
    .procedure(stockPosts.putRecord, {
      origin,
      input: { ...target, rkey, record: edit, swapRecord: created.cid },
    })
    .pipe(auth);

  yield* xrpc
    .procedure(stockPosts.deleteRecord, {
      origin,
      input: { ...target, rkey: other, swapRecord: temporary.cid },
    })
    .pipe(auth);

  const third = yield* post(a, "While disconnected", "2026-12-17T12:00:04Z");
  const [stockCursor, demoCursor] = before.checkpoints;

  assert.ok(stockCursor && demoCursor);

  const stockFirst = yield* firstSequence(origin, stockCursor);
  const demoFirst = yield* firstSequence(a.origin, demoCursor);

  assert.ok(stockFirst > stockCursor);
  assert.equal(demoFirst, demoCursor);

  const resumed = yield* open("resume", before.port);

  assert.deepEqual(resumed.requested, Arr.map(before.checkpoints, String));
  assert.deepEqual(resumed.cursors, [String(before.seq)]);
  assert.equal(resumed.seq, before.seq + 3);
  assert.deepEqual(resumed.posts, [
    third,
    {
      uri: created.uri,
      cid: edited.cid,
      author: stock.did,
      text: edit.text,
      createdAt: edit.createdAt,
    },
    second,
    first,
  ]);

  const clean = yield* open("rebuild");

  assert.deepEqual(clean.requested, ["0", "0", "0"]);
  assert.deepEqual(clean.cursors, ["0"]);
  assert.deepEqual(clean.posts, resumed.posts);
  assert.deepEqual(clean.heads, resumed.heads);
  assert.deepEqual(clean.checkpoints, resumed.checkpoints);
  yield* Effect.logInfo(
    "Mixed replay matched the clean timeline, all three signed heads and provider cursors",
    {
      resume: resumed.requested,
      stockFirst,
      demoFirst,
      relay: resumed.cursors,
      posts: resumed.posts.length,
    },
  );
});

BunRuntime.runMain(
  run.pipe(
    Effect.scoped,
    Effect.provide([
      BunFileSystem.layer,
      BunStdio.layer,
      Core,
      Socket.layerWebSocketConstructorGlobal,
      SignedRepo.Repository.layer,
    ]),
    Effect.timeout("35 seconds"),
  ),
);
