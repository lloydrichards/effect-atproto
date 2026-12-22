import assert from "node:assert/strict";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { XrpcClient } from "effect-atproto";
import { PostCollection, createRecord } from "@repo/domain/Post";
import { getTimeline } from "@repo/domain/Timeline";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { authorized, launch } from "../../../relay/test/support/server.js";
import { AppViewRoutes, ingestion } from "../../src/AppView.js";
import { AppViewStore } from "../../src/Store.js";

export const Core = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

export function startAppView(
  database: string,
  relayOrigin: string,
  cursors: Array<string>,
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
          const cursor = new URL(url).searchParams.get("cursor");
          assert.ok(cursor !== null, "AppView must subscribe with a cursor");
          cursors.push(cursor);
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

export const post = Effect.fn("Test.post")(function* (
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

export const readTimeline = (
  origin: string,
  params: { readonly limit?: number; readonly cursor?: string } = {},
) =>
  XrpcClient.use((client) =>
    client.query(getTimeline, {
      origin,
      params,
    }),
  );

export const readCheckpoint = Effect.fnUntraced(function* (
  database: string,
  relay: string,
) {
  const services = yield* Layer.build(
    AppViewStore.layer(relay).pipe(
      Layer.provide(SqliteClient.layer({ filename: database })),
    ),
  );

  return yield* Context.get(services, AppViewStore).checkpoint;
}, Effect.scoped);

export const waitForIndex = Effect.fnUntraced(function* (
  database: string,
  relay: string,
  seq: number,
) {
  let checkpoint = yield* readCheckpoint(database, relay);

  while (checkpoint.seq < seq) {
    yield* Effect.sleep("25 millis");
    checkpoint = yield* readCheckpoint(database, relay);
  }

  assert.equal(checkpoint.seq, seq);

  return checkpoint;
});
