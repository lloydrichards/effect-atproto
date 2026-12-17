import { Secp256k1Keypair } from "@atproto/crypto";
import { Repo, MemoryBlockstore, verifyDiffCar } from "@atproto/repo";
import { BunFileSystem, BunHttpServer } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { AccountVerifier, XrpcClient, type Xrpc } from "@repo/atproto";
import { subscribeRepos, type Commit } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Context,
  Data,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Redacted,
  Stream,
  String as Text,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { Socket } from "effect/socket";
import { SqlClient } from "effect/sql";
import { expect, it } from "vitest";
import { createRecord, PostCollection } from "../src/pds/Contract.js";
import { localSession } from "../src/pds/LocalSession.js";
import { PdsRepository } from "../src/pds/Repository.js";
import { PdsRoutes } from "../src/pds/Routes.js";

const aliceDid = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const bobDid = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
const aliceToken = Text.repeat("a", 64);
const bobToken = Text.repeat("b", 64);

const isCommit =
  Data.taggedEnum<Xrpc.SubscriptionMessage<typeof subscribeRepos>>().$is(
    "#commit",
  );

interface TestPds {
  readonly database: string;
  readonly did: string;
  readonly key: Secp256k1Keypair;
  readonly token: string;
}

const start = Effect.fnUntraced(function* (
  config: TestPds,
  verifier?: Layer.Layer<AccountVerifier>,
) {
  const accountVerifier =
    verifier ?? localSession(config.did, Redacted.make(config.token));

  const state = PdsRepository.layer({
    did: config.did,
    key: config.key,
  }).pipe(Layer.provide(SqliteClient.layer({ filename: config.database })));

  const routes = PdsRoutes.pipe(
    Layer.provide(state),
    Layer.provide(accountVerifier),
  );

  const context = yield* Layer.build(
    HttpRouter.serve(routes, {
      disableLogger: true,
      disableListenLog: true,
    }).pipe(
      Layer.provideMerge(
        BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }),
      ),
    ),
  );

  return HttpServer.formatAddress(
    Context.get(context, HttpServer.HttpServer).address,
  );
});

const Client = Layer.merge(
  XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  Socket.layerWebSocketConstructorGlobal,
);

function post(text: string) {
  return { $type: PostCollection, text, createdAt: "2026-12-17T00:00:00.000Z" };
}

function create(
  origin: string,
  did: string,
  token: string | undefined,
  text: string,
  rkey?: string,
  swapCommit?: string,
) {
  const writeOptions: Partial<Record<"rkey" | "swapCommit", string>> = {};

  if (rkey !== undefined) writeOptions.rkey = rkey;

  if (swapCommit !== undefined) writeOptions.swapCommit = swapCommit;

  return Effect.flatMap(XrpcClient, (client) =>
    client.procedure(createRecord, {
      origin,
      input: {
        repo: did,
        collection: PostCollection,
        ...writeOptions,
        record: post(text),
      },
    }),
  ).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, {
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    }),
  );
}

const verify = Effect.fnUntraced(function* (
  commit: Commit,
  config: TestPds,
  previous: Repo | null,
  rkey: string,
  text: string,
) {
  const diff = yield* Effect.promise(() =>
    verifyDiffCar(previous, commit.blocks, config.did, config.key.did()),
  );

  const repo = yield* Effect.promise(() =>
    Repo.createFromCommit(
      previous?.storage ?? new MemoryBlockstore(),
      diff.commit,
    ),
  );

  expect(commit.repo).toBe(config.did);
  expect(String(commit.commit)).toBe(repo.cid.toString());
  expect(commit.rev).toBe(repo.commit.rev);
  expect(
    yield* Effect.promise(() => repo.getRecord(PostCollection, rkey)),
  ).toEqual(post(text));

  return repo;
});

function run<A, E>(
  effect: Effect.Effect<
    A,
    E,
    XrpcClient | Socket.WebSocketConstructor | FileSystem.FileSystem
  >,
) {
  return Effect.runPromise(
    effect.pipe(
      Effect.provide([Client, BunFileSystem.layer]),
      Effect.timeout("8 seconds"),
    ),
  );
}

it("accepts only the correct account and emits signed public commits on two independent PDSes", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const alice = {
          database: directory + "/alice.sqlite",
          did: aliceDid,
          key: yield* Effect.promise(() => Secp256k1Keypair.create()),
          token: aliceToken,
        };

        const bob = {
          database: directory + "/bob.sqlite",
          did: bobDid,
          key: yield* Effect.promise(() => Secp256k1Keypair.create()),
          token: bobToken,
        };

        const aliceOrigin = yield* start(alice);
        const bobOrigin = yield* start(bob);

        const missing = yield* Effect.flip(
          create(aliceOrigin, alice.did, undefined, "No credentials"),
        );

        expect(missing).toHaveProperty("_tag", "XrpcRemoteError");
        expect(missing).toHaveProperty("status", 401);

        const wrongToken = yield* Effect.flip(
          create(aliceOrigin, alice.did, bob.token, "Foreign token"),
        );

        expect(wrongToken).toHaveProperty("_tag", "XrpcRemoteError");
        expect(wrongToken).toHaveProperty("status", 401);

        const wrongRepo = yield* Effect.flip(
          create(aliceOrigin, bob.did, alice.token, "Wrong repository"),
        );

        expect(wrongRepo).toHaveProperty("_tag", "XrpcRemoteError");
        expect(wrongRepo).toHaveProperty("status", 403);

        const client = yield* XrpcClient;

        for (const [validate, createdAt] of [
          [false, "2026-12-17T12:00:00Z"],
          [true, "2026-12-17T12:00:00-00:00"],
        ] as const) {
          const rejected = yield* Effect.flip(
            client
              .procedure(createRecord, {
                origin: aliceOrigin,
                input: {
                  repo: alice.did,
                  collection: PostCollection,
                  validate,
                  record: {
                    $type: PostCollection,
                    text: "Rejected",
                    createdAt,
                  },
                },
              })
              .pipe(
                Effect.provideService(FetchHttpClient.RequestInit, {
                  headers: { authorization: `Bearer ${alice.token}` },
                }),
              ),
          );

          expect(rejected).toHaveProperty("reason.code", "InvalidRequest");
        }

        const future = yield* Effect.flip(
          Stream.runDrain(
            client.subscribe(subscribeRepos, {
              origin: aliceOrigin,
              params: { cursor: 1 },
            }),
          ),
        );

        expect(future).toHaveProperty("reason._tag", "Remote");
        expect(future).toHaveProperty("reason.error._tag", "Declared");
        expect(future).toHaveProperty("reason.error.code", "FutureCursor");

        const aliceWrite = yield* create(
          aliceOrigin,
          alice.did,
          alice.token,
          "Alice posted",
          "3jui7kd2z2y2e",
        );

        const bobWrite = yield* create(
          bobOrigin,
          bob.did,
          bob.token,
          "Bob posted",
          "3jui7kd2z2y2e",
        );

        const firstAlice = yield* Deferred.make<Commit>();

        const reader = yield* Effect.forkChild(
          client
            .subscribe(subscribeRepos, {
              origin: aliceOrigin,
              params: { cursor: 0 },
            })
            .pipe(
              Stream.filter(isCommit),
              Stream.tap(({ payload }) =>
                Deferred.succeed(firstAlice, payload),
              ),
              Stream.take(2),
              Stream.runCollect,
            ),
        );

        const aliceCommit = yield* Deferred.await(firstAlice);

        const bobMessages = yield* client
          .subscribe(subscribeRepos, {
            origin: bobOrigin,
            params: { cursor: 0 },
          })
          .pipe(Stream.filter(isCommit), Stream.take(1), Stream.runCollect);

        const bobCommit = bobMessages[0]?.payload;

        if (!bobCommit)
          return yield* Effect.die(
            new Error("Bob's stream produced no commit."),
          );
        expect([aliceCommit.seq, bobCommit.seq]).toEqual([1, 1]);
        expect(aliceCommit.since).toBeNull();
        expect(aliceCommit).not.toHaveProperty("prevData");
        expect(String(aliceCommit.commit)).toBe(aliceWrite.commit.cid);
        expect(String(bobCommit.commit)).toBe(bobWrite.commit.cid);
        expect(String(aliceCommit.ops[0]?.cid)).toBe(aliceWrite.cid);
        expect(String(bobCommit.ops[0]?.cid)).toBe(bobWrite.cid);

        const aliceRepo = yield* verify(
          aliceCommit,
          alice,
          null,
          "3jui7kd2z2y2e",
          "Alice posted",
        );

        yield* verify(bobCommit, bob, null, "3jui7kd2z2y2e", "Bob posted");

        const duplicate = yield* Effect.flip(
          create(
            aliceOrigin,
            alice.did,
            alice.token,
            "Duplicate",
            "3jui7kd2z2y2e",
          ),
        );

        expect(duplicate).toMatchObject({
          status: 409,
          reason: { code: "RecordAlreadyExists" },
        });
        yield* create(
          aliceOrigin,
          alice.did,
          alice.token,
          "Alice again",
          "3jui7kd2z2y2f",
        );
        const messages = yield* Fiber.join(reader);
        expect(Arr.map(messages, ({ payload }) => payload.seq)).toEqual([1, 2]);
        const second = messages[1]?.payload;

        if (!second)
          return yield* Effect.die(
            new Error("Alice's stream did not tail the second commit."),
          );
        expect(second.since).toBe(aliceCommit.rev);
        expect(String(second.prevData)).toBe(String(aliceRepo.commit.data));
        yield* verify(second, alice, aliceRepo, "3jui7kd2z2y2f", "Alice again");
      }),
    ),
  ));

it("keeps the head and replay intact across restart and checks the granted write scope", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const config = {
          database: directory + "/alice.sqlite",
          did: aliceDid,
          key: yield* Effect.promise(() => Secp256k1Keypair.create()),
          token: aliceToken,
        };

        const unprivileged = Layer.succeed(AccountVerifier, {
          verify: Effect.fnUntraced(function* () {
            return {
              account: { did: config.did, scopes: [] },
              nonce: "fixture",
            };
          }),
        });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const origin = yield* start(config, unprivileged);

            const rejected = yield* Effect.flip(
              create(origin, config.did, config.token, "No create scope"),
            );

            expect(rejected).toMatchObject({
              status: 403,
              reason: { code: "Forbidden" },
            });
          }),
        );

        const first = yield* Effect.scoped(
          Effect.gen(function* () {
            const origin = yield* start(config);

            return yield* create(
              origin,
              config.did,
              config.token,
              "Before restart",
              "3jui7kd2z2y2e",
            );
          }),
        );

        const reopened = yield* start(config);

        const second = yield* create(
          reopened,
          config.did,
          config.token,
          "After restart",
          "3jui7kd2z2y2f",
        );

        const client = yield* XrpcClient;

        const replay = yield* client
          .subscribe(subscribeRepos, {
            origin: reopened,
            params: { cursor: 1 },
          })
          .pipe(Stream.filter(isCommit), Stream.take(2), Stream.runCollect);

        expect(
          Arr.map(replay, ({ payload }) => [
            payload.seq,
            String(payload.commit),
          ]),
        ).toEqual([
          [1, first.commit.cid],
          [2, second.commit.cid],
        ]);
        expect(replay[1]?.payload.since).toBe(first.commit.rev);
      }),
    ),
  ));

it("leaves the old head and cursor intact if saving the event fails", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const config = {
          database: directory + "/alice.sqlite",
          did: aliceDid,
          key: yield* Effect.promise(() => Secp256k1Keypair.create()),
          token: aliceToken,
        };

        const origin = yield* start(config);

        const first = yield* create(
          origin,
          config.did,
          config.token,
          "First post",
          "3jui7kd2z2y2e",
        );

        const sql = yield* Layer.build(
          SqliteClient.layer({ filename: config.database }),
        ).pipe(
          Effect.map((context) => Context.get(context, SqlClient.SqlClient)),
        );

        yield* sql`CREATE TRIGGER fail_event BEFORE INSERT ON pds_repo_event
      BEGIN SELECT RAISE(ABORT, 'test event failure'); END`;

        const rejected = yield* Effect.flip(
          create(
            origin,
            config.did,
            config.token,
            "Second post",
            "3jui7kd2z2y2f",
            first.commit.cid,
          ),
        );

        expect(rejected).toMatchObject({
          status: 500,
          reason: { code: "InternalServerError" },
        });
        yield* sql`DROP TRIGGER fail_event`;

        const second = yield* create(
          origin,
          config.did,
          config.token,
          "Second post",
          "3jui7kd2z2y2f",
          first.commit.cid,
        );

        const client = yield* XrpcClient;

        const events = yield* client
          .subscribe(subscribeRepos, { origin, params: { cursor: 0 } })
          .pipe(Stream.filter(isCommit), Stream.take(2), Stream.runCollect);

        expect(
          Arr.map(events, ({ payload }) => [
            payload.seq,
            String(payload.commit),
          ]),
        ).toEqual([
          [1, first.commit.cid],
          [2, second.commit.cid],
        ]);
      }),
    ),
  ));
