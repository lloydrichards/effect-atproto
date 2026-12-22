import { SqliteClient } from "@effect/sql-sqlite-bun";
import {
  Car,
  SignedRepo,
  Sync,
  Syntax,
  type Xrpc,
  XrpcGroup,
  XrpcServer,
} from "effect-atproto";
import { subscribeRepos } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Data,
  Effect,
  Layer,
  Predicate,
  Schema,
  type Scope,
  Stream,
  String as Text,
} from "effect";
import { httpLayer } from "./http.js";
import { Socket } from "effect/socket";
import { ingestion } from "../../src/Relay.js";
import { RelayStore } from "../../src/Store.js";
import type { RelaySource } from "../../src/Verify.js";
import { launch } from "./server.js";

export const time = "2026-12-17T12:00:00Z";

export const withRepository = <A, E>(
  test: Effect.Effect<A, E, SignedRepo.Repository | Scope.Scope>,
) =>
  Layer.build(SignedRepo.Repository.layer).pipe(
    Effect.flatMap((context) => Effect.provide(test, context)),
    Effect.scoped,
    Effect.timeout("8 seconds"),
  );

const feed = {
  ...subscribeRepos,
  message: {
    ...subscribeRepos.message,
    "#identity": Sync.subscribeRepos.message["#identity"],
  },
} as const;

type Message = Xrpc.SubscriptionMessage<typeof feed>;

export const messages = Data.taggedEnum<Message>();

export const commit = (write: SignedRepo.StagedWrite, seq: number) =>
  messages["#commit"]({
    payload: {
      ...write.diff,
      seq,
      time,
      rebase: false,
      tooBig: false,
      blobs: [],
    },
  });

export const provider = Effect.fnUntraced(function* (
  events: (
    cursor: number,
  ) => Stream.Stream<Message, XrpcServer.DeclaredError<"InternalServerError">>,
) {
  const group = XrpcGroup.make("test-provider", feed);
  const cursors: Array<number> = [];

  const handlers = XrpcServer.handlers<typeof group, never>(group, (builder) =>
    builder.handle(feed, ({ params }) => {
      const cursor = params.cursor ?? -1;
      cursors.push(cursor);

      return events(cursor);
    }),
  );

  const address = yield* launch(
    XrpcServer.layer(group).pipe(Layer.provide(handlers)),
  );

  return { origin: Text.replace(address, "127.0.0.1", "localhost"), cursors };
});

export const followWithInterval =
  (discoveryMs?: number) =>
  (
    source: RelaySource,
    transport: (url: URL) => Effect.Effect<Response>,
    ...others: ReadonlyArray<RelaySource>
  ) =>
    Layer.build(
      ingestion([source, ...others], discoveryMs).pipe(
        Layer.provide([
          httpLayer(transport),
          Socket.layerWebSocketConstructorGlobal,
        ]),
      ),
    );

export const follow = followWithInterval();

// Allocate a separate store for each run, after the provider ports are known.
const database = (sources: ReadonlyArray<RelaySource>) =>
  RelayStore.layer(sources).pipe(
    Layer.provide(SqliteClient.layer({ filename: ":memory:" })),
  );

export const withRelayDatabase = (...sources: ReadonlyArray<RelaySource>) =>
  Effect.provide(database(sources));

export const live = (...events: ReadonlyArray<Message>) =>
  Stream.fromArray(events).pipe(Stream.concat(Stream.never));

export const commits = (store: typeof RelayStore.Service) =>
  store
    .events(0)
    .pipe(
      Stream.mapEffect((message) =>
        Predicate.isTagged(message, "#commit")
          ? Effect.succeed(message.payload)
          : Effect.die("Expected a commit"),
      ),
    );

export const reset = Effect.fnUntraced(function* (
  write: SignedRepo.StagedWrite,
  seq: number,
) {
  const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(write.diff.repo);
  const archive = yield* Car.read(write.snapshot);
  const root = write.diff.commit;

  const blocks = yield* Car.write(
    [root],
    Arr.filter(archive.blocks, (block) => block.cid.equals(root)),
  );

  return messages["#sync"]({
    payload: { did, seq, rev: write.diff.rev, time, blocks },
  });
});
