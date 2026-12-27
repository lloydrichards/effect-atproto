import { Secp256k1Keypair } from "@atproto/crypto";
import {
  Repo as ReferenceRepo,
  MemoryBlockstore,
  verifyDiffCar,
} from "@atproto/repo";
import { BunFileSystem, BunHttpServer } from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import {
  Car,
  Repo,
  XrpcServer,
  XrpcClient,
  type Xrpc,
} from "@effect-atproto/core";
import { getRecord, listRecords } from "@repo/domain/Post";
import { subscribeRepos, type Commit } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Context,
  Option,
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
import { assert, expect, it } from "vitest";
import {
  createRecord,
  CreatePostScope,
  putRecord,
  deleteRecord,
  PostCollection,
} from "../src/pds/Contract.js";
import { localSession } from "../src/pds/LocalSession.js";
import { PdsRepository } from "../src/pds/Repository.js";
import { PdsRoutes } from "../src/pds/Routes.js";

class ReferenceRepoError extends Data.TaggedError("ReferenceRepoError")<{
  readonly cause: unknown;
}> {}

const reference = <A>(operation: () => PromiseLike<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new ReferenceRepoError({ cause }),
  });

const signingKey = reference(() => Secp256k1Keypair.create());

const aliceDid = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const bobDid = "did:web:localhost%3a9002";
const aliceToken = Text.repeat("a", 64);
const bobToken = Text.repeat("b", 64);

const isCommit =
  Data.taggedEnum<Xrpc.SubscriptionMessage<typeof subscribeRepos>>().$is(
    "#commit",
  );

interface TestPds {
  readonly database: string;
  readonly did: string;
  readonly handle?: string;
  readonly key: Secp256k1Keypair;
  readonly token: string;
}

const start = Effect.fnUntraced(function* (
  config: TestPds,
  verifier?: Layer.Layer<XrpcServer.AccountVerifier>,
) {
  const accountVerifier =
    verifier ?? localSession(config.did, Redacted.make(config.token));

  const state = PdsRepository.layer(config).pipe(
    Layer.provide(SqliteClient.layer({ filename: config.database })),
  );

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
  { did, token }: { readonly did: string; readonly token?: string },
  text: string,
  rkey?: string,
  swapCommit?: string,
) {
  const writeOptions: Partial<Record<"rkey" | "swapCommit", string>> = {};

  if (rkey !== undefined) writeOptions.rkey = rkey;

  if (swapCommit !== undefined) writeOptions.swapCommit = swapCommit;

  return Effect.flatMap(XrpcClient.Client, (client) =>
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
  rkey: string,
  text: string,
  previous?: ReferenceRepo,
) {
  const diff = yield* reference(() =>
    verifyDiffCar(
      previous ?? null,
      commit.blocks,
      config.did,
      config.key.did(),
    ),
  );

  const repo = yield* reference(() =>
    ReferenceRepo.createFromCommit(
      previous?.storage ?? new MemoryBlockstore(),
      diff.commit,
    ),
  );

  expect(commit.repo).toBe(config.did);
  expect(String(commit.commit)).toBe(repo.cid.toString());
  expect(commit.rev).toBe(repo.commit.rev);
  expect(yield* reference(() => repo.getRecord(PostCollection, rkey))).toEqual(
    post(text),
  );

  return repo;
});

const withRepoDatabase = (filename: string) =>
  Effect.provide(SqliteClient.layer({ filename }));

function run<A, E>(
  effect: Effect.Effect<
    A,
    E,
    XrpcClient.Client | Socket.WebSocketConstructor | FileSystem.FileSystem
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
          key: yield* signingKey,
          token: aliceToken,
        };

        const bob = {
          database: directory + "/bob.sqlite",
          did: bobDid,
          key: yield* signingKey,
          token: bobToken,
        };

        const aliceOrigin = yield* start(alice);
        const bobOrigin = yield* start(bob);

        const missing = yield* Effect.flip(
          create(aliceOrigin, { did: alice.did }, "No credentials"),
        );

        expect(missing).toHaveProperty("_tag", "XrpcRemoteError");
        expect(missing).toHaveProperty("status", 401);

        const wrongToken = yield* Effect.flip(
          create(
            aliceOrigin,
            { did: alice.did, token: bob.token },
            "Foreign token",
          ),
        );

        expect(wrongToken).toHaveProperty("_tag", "XrpcRemoteError");
        expect(wrongToken).toHaveProperty("status", 401);

        const client = yield* XrpcClient.Client;

        const publication = {
          repo: alice.did,
          collection: PostCollection,
          record: post("Rejected"),
        };

        yield* Effect.forEach(
          [
            [
              { ...publication, repo: bob.did, record: "bad record" },
              403,
              "Forbidden",
              undefined,
            ],
            [
              { ...publication, collection: "not-a-collection" },
              400,
              "InvalidRequest",
              "This PDS accepts text posts.",
            ],
            [
              { ...publication, validate: false },
              400,
              "InvalidRequest",
              "This PDS requires record validation.",
            ],
            [
              {
                ...publication,
                record: {
                  ...publication.record,
                  createdAt: "2026-12-17T12:00:00-00:00",
                },
              },
              400,
              "InvalidRequest",
              "Expected a text-only post with a valid createdAt.",
            ],
          ] as const,
          ([input, status, code, message]) =>
            Effect.gen(function* () {
              const rejected = yield* Effect.flip(
                client
                  .procedure(createRecord, {
                    origin: aliceOrigin,
                    input,
                  })
                  .pipe(
                    Effect.provideService(FetchHttpClient.RequestInit, {
                      headers: { authorization: `Bearer ${alice.token}` },
                    }),
                  ),
              );

              expect(rejected).toMatchObject({
                status,
                reason: { code, message: Option.fromNullishOr(message) },
              });
              expect(rejected).toHaveProperty("reason._tag", "Declared");
            }),
          { discard: true },
        );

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
          alice,
          "Alice posted",
          "3jui7kd2z2y2e",
        );

        const bobWrite = yield* create(
          bobOrigin,
          bob,
          "Bob posted",
          "3jui7kd2z2y2e",
        );

        expect(bobWrite.uri).toBe(
          `at://${bob.did}/${PostCollection}/3jui7kd2z2y2e`,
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

        assert.isDefined(bobCommit, "Bob's stream produced no commit.");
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
          "3jui7kd2z2y2e",
          "Alice posted",
        );

        yield* verify(bobCommit, bob, "3jui7kd2z2y2e", "Bob posted");

        const duplicate = yield* Effect.flip(
          create(aliceOrigin, alice, "Duplicate", "3jui7kd2z2y2e"),
        );

        expect(duplicate).toMatchObject({
          status: 409,
          reason: { code: "RecordAlreadyExists" },
        });

        const stale = yield* Effect.flip(
          create(
            aliceOrigin,
            alice,
            "Stale commit precondition",
            undefined,
            "stale-cid",
          ),
        );

        expect(stale).toMatchObject({
          status: 400,
          reason: { code: "InvalidSwap" },
        });
        expect(stale).toHaveProperty("reason._tag", "Declared");
        yield* create(aliceOrigin, alice, "Alice again", "3jui7kd2z2y2f");
        const messages = yield* Fiber.join(reader);
        expect(Arr.map(messages, ({ payload }) => payload.seq)).toEqual([1, 2]);
        const second = messages[1]?.payload;

        assert.isDefined(
          second,
          "Alice's stream did not tail the second commit.",
        );
        expect(second.since).toBe(aliceCommit.rev);
        expect(String(second.prevData)).toBe(String(aliceRepo.commit.data));
        yield* verify(second, alice, "3jui7kd2z2y2f", "Alice again", aliceRepo);
      }),
    ),
  ));

it("limits create-only authorization to creating posts", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const config = {
          database: ":memory:",
          did: aliceDid,
          key: yield* signingKey,
          token: aliceToken,
        };

        const verifier = Layer.succeed(XrpcServer.AccountVerifier, {
          verify: Effect.fn("AccountVerifier.verify")(() =>
            Effect.succeed({
              account: { did: aliceDid, scopes: [CreatePostScope] },
              nonce: "fixture",
            }),
          ),
        });

        const origin = yield* start(config, verifier);
        const client = yield* XrpcClient.Client;

        const target = {
          repo: aliceDid,
          collection: PostCollection,
          rkey: "3jui7kd2z2y2e",
        } as const;

        const created = yield* create(origin, config, "Original", target.rkey);
        expect(created.uri).toContain(target.rkey);

        const put = yield* Effect.flip(
          client.procedure(putRecord, {
            origin,
            input: { ...target, record: post("Edited") },
          }),
        );

        const remove = yield* Effect.flip(
          client.procedure(deleteRecord, { origin, input: target }),
        );

        const insert = {
          $type: "com.atproto.repo.applyWrites#create",
          collection: PostCollection,
          value: post("New"),
        } as const;

        const createdPosts = yield* client.procedure(Repo.applyWrites, {
          origin,
          input: { repo: aliceDid, writes: [insert, insert] },
        });

        expect(createdPosts.results).toHaveLength(2);

        const mixed = yield* Effect.flip(
          client.procedure(Repo.applyWrites, {
            origin,
            input: {
              repo: aliceDid,
              writes: [
                insert,
                {
                  $type: "com.atproto.repo.applyWrites#delete",
                  collection: PostCollection,
                  rkey: target.rkey,
                },
              ],
            },
          }),
        );

        expect(mixed).toMatchObject({
          status: 403,
          reason: { code: "Forbidden" },
        });
        expect(put).toMatchObject({
          status: 403,
          reason: { code: "Forbidden" },
        });
        expect(remove).toMatchObject({
          status: 403,
          reason: { code: "Forbidden" },
        });
      }).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          headers: { authorization: `Bearer ${aliceToken}` },
        }),
      ),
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
          key: yield* signingKey,
          token: aliceToken,
        };

        const unprivileged = Layer.succeed(XrpcServer.AccountVerifier, {
          verify: Effect.fn("AccountVerifier.verify")(() =>
            Effect.succeed({
              account: { did: config.did, scopes: [] },
              nonce: "fixture",
            }),
          ),
        });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const origin = yield* start(config, unprivileged);

            const rejected = yield* Effect.flip(
              create(origin, config, "No create scope"),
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
              config,
              "Before restart",
              "3jui7kd2z2y2e",
            );
          }),
        );

        const reopened = yield* start(config);

        const second = yield* create(
          reopened,
          config,
          "After restart",
          "3jui7kd2z2y2f",
        );

        const client = yield* XrpcClient.Client;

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

it("reads records without authentication and resumes a page after reopening the repository", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const config = {
          database: directory + "/alice.sqlite",
          did: aliceDid,
          handle: "alice.test",
          key: yield* signingKey,
          token: aliceToken,
        } as const;

        const client = yield* XrpcClient.Client;
        const params = { repo: config.did, collection: PostCollection };
        const middleKey = "3jui7kd2z2y2f";

        const publish = (origin: string, rkey: string, text: string) =>
          create(origin, config, text, rkey).pipe(
            Effect.map(({ uri, cid }) => {
              expect(uri).toBe(`at://${config.did}/${PostCollection}/${rkey}`);

              return { uri, cid, value: post(text) };
            }),
          );

        const { oldest, middle, newest, cursor } = yield* Effect.scoped(
          Effect.gen(function* () {
            const origin = yield* start(config);

            expect(
              yield* client.query(listRecords, { origin, params }),
            ).toEqual({ records: [] });

            const published = yield* Effect.all({
              middle: publish(origin, middleKey, "Middle post"),
              oldest: publish(origin, "3jui7kd2z2y2e", "Oldest post"),
              newest: publish(origin, "3jui7kd2z2y2g", "Newest post"),
            });

            expect(
              yield* client.query(getRecord, {
                origin,
                params: { ...params, rkey: middleKey },
              }),
            ).toEqual(published.middle);

            const page = yield* client.query(listRecords, {
              origin,
              params: { ...params, limit: 2 },
            });

            expect(page.records).toEqual([published.newest, published.middle]);

            if (page.cursor === undefined)
              assert.fail("Expected a continuation cursor.");

            return { ...published, cursor: page.cursor };
          }),
        );

        const origin = yield* start(config);

        expect(
          yield* client.query(getRecord, {
            origin,
            params: { ...params, rkey: middleKey, cid: middle.cid },
          }),
        ).toEqual(middle);
        expect(
          yield* client.query(listRecords, {
            origin,
            params: { ...params, limit: 2, cursor },
          }),
        ).toEqual({ records: [oldest] });

        const reverse = {
          ...params,
          repo: "ALICE.TEST",
          limit: 2,
          reverse: true,
        } as const;

        const ascending = yield* client.query(listRecords, {
          origin,
          params: reverse,
        });

        expect(ascending.records).toEqual([oldest, middle]);

        if (ascending.cursor === undefined)
          assert.fail("Expected an ascending continuation cursor.");

        expect(
          yield* client.query(listRecords, {
            origin,
            params: { ...reverse, cursor: ascending.cursor },
          }),
        ).toEqual({ records: [newest] });
        expect(
          yield* client.query(listRecords, {
            origin,
            params: { ...params, collection: "app.bsky.actor.profile" },
          }),
        ).toEqual({ records: [] });

        yield* Effect.forEach(
          [
            [{ ...params, rkey: middleKey, cid: oldest.cid }, "RecordNotFound"],
            [{ ...params, rkey: "3jui7kd2z2y2h" }, "RecordNotFound"],
            [{ ...params, repo: bobDid, rkey: middleKey }, "InvalidRequest"],
          ] as const,
          ([filters, code]) =>
            Effect.gen(function* () {
              const failure = yield* Effect.flip(
                client.query(getRecord, { origin, params: filters }),
              );

              expect(failure).toMatchObject({ status: 400, reason: { code } });
            }),
          { discard: true },
        );

        const wrongRepo = yield* Effect.flip(
          client.query(listRecords, {
            origin,
            params: { ...params, repo: bobDid },
          }),
        );

        expect(wrongRepo).toMatchObject({
          status: 400,
          reason: { code: "InvalidRequest" },
        });
      }),
    ),
  ));

it("applies mixed writes in one signed event and rolls back the entire batch on failure", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const config = {
          database: directory + "/alice.sqlite",
          did: aliceDid,
          key: yield* signingKey,
          token: aliceToken,
        };

        const origin = yield* start(config);

        const client = yield* XrpcClient.Client;
        const a = "old";
        const b = "self";
        const c = "3jui7kd2z2y2g";

        const insert = (rkey: string, text: string) =>
          ({
            $type: "com.atproto.repo.applyWrites#create",
            collection: PostCollection,
            rkey,
            value: post(text),
          }) as const;

        const put = (rkey: string, text: string) =>
          client.procedure(putRecord, {
            origin,
            input: {
              repo: aliceDid,
              collection: PostCollection,
              rkey,
              record: post(text),
            },
          });

        const seed = yield* put(a, "First");
        const first = yield* put(b, "Second");

        assert.isDefined(seed.commit);
        assert.isDefined(first.commit);

        const batch = client.procedure(Repo.applyWrites, {
          origin,
          input: {
            repo: aliceDid,
            swapCommit: first.commit.cid,
            writes: [
              {
                $type: "com.atproto.repo.applyWrites#delete",
                collection: PostCollection,
                rkey: a,
              },
              {
                $type: "com.atproto.repo.applyWrites#update",
                collection: PostCollection,
                rkey: b,
                value: post("Edited"),
              },
              insert(c, "First"),
            ],
          },
        });

        const duplicate = yield* Effect.flip(
          client.procedure(Repo.applyWrites, {
            origin,
            input: {
              repo: aliceDid,
              writes: [insert(c, "Third"), insert(c, "Duplicate")],
            },
          }),
        );

        expect(duplicate).toMatchObject({
          status: 400,
          reason: { code: "InvalidRequest" },
        });

        const sql = yield* Layer.build(
          SqliteClient.layer({ filename: config.database }),
        ).pipe(
          Effect.map((context) => Context.get(context, SqlClient.SqlClient)),
        );

        yield* sql`CREATE TRIGGER fail_event BEFORE INSERT ON pds_repo_event
      BEGIN SELECT RAISE(ABORT, 'test event failure'); END`;

        expect(yield* Effect.flip(batch)).toMatchObject({
          status: 500,
          reason: { code: "InternalServerError" },
        });

        const before = yield* client.query(listRecords, {
          origin,
          params: { repo: aliceDid, collection: PostCollection },
        });

        expect(Arr.map(before.records, (record) => record.value)).toEqual([
          post("Second"),
          post("First"),
        ]);
        yield* sql`DROP TRIGGER fail_event`;

        const second = yield* batch;
        assert.isDefined(second.commit);
        expect(second.results).toMatchObject([
          { $type: "com.atproto.repo.applyWrites#deleteResult" },
          {
            $type: "com.atproto.repo.applyWrites#updateResult",
            uri: `at://${aliceDid}/${PostCollection}/${b}`,
          },
          {
            $type: "com.atproto.repo.applyWrites#createResult",
            uri: `at://${aliceDid}/${PostCollection}/${c}`,
          },
        ]);
        expect(yield* Effect.flip(batch)).toMatchObject({
          status: 400,
          reason: { code: "InvalidSwap" },
        });

        const events = yield* client
          .subscribe(subscribeRepos, { origin, params: { cursor: 0 } })
          .pipe(Stream.filter(isCommit), Stream.take(3), Stream.runCollect);

        expect(
          Arr.map(events, ({ payload }) => [
            payload.seq,
            String(payload.commit),
          ]),
        ).toEqual([
          [1, seed.commit.cid],
          [2, first.commit.cid],
          [3, second.commit.cid],
        ]);

        const [initial, fixed, mixed] = events;
        assert.isDefined(initial);
        assert.isDefined(fixed);
        assert.isDefined(mixed);
        const archive = yield* Car.read(mixed.payload.blocks);

        expect(Arr.map(mixed.payload.ops, (op) => op.action)).toEqual([
          "delete",
          "update",
          "create",
        ]);

        expect(
          Arr.every(
            mixed.payload.ops,
            ({ cid }) => cid === null || Option.isSome(archive.get(cid)),
          ),
        ).toBe(true);

        const original = yield* verify(initial.payload, config, a, "First");

        const previous = yield* verify(
          fixed.payload,
          config,
          b,
          "Second",
          original,
        );

        const repo = yield* verify(
          mixed.payload,
          config,
          b,
          "Edited",
          previous,
        );

        expect(
          yield* reference(() => repo.getRecord(PostCollection, a)),
        ).toBeNull();
        expect(
          yield* reference(() => repo.getRecord(PostCollection, c)),
        ).toEqual(post("First"));
      }).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          headers: { authorization: `Bearer ${aliceToken}` },
        }),
      ),
    ),
  ));

it("distinguishes a mismatched database, a missing head and a database failure", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const key = yield* signingKey;

        const open = (did: string) =>
          Layer.build(PdsRepository.layer({ did, key }));

        const state = yield* open(aliceDid);
        const repo = Context.get(state, PdsRepository);
        expect(Option.isNone(yield* repo.snapshot)).toBe(true);
        expect(yield* Effect.flip(open(bobDid))).toMatchObject({
          _tag: "PdsRepositoryError",
          reason: "BindingMismatch",
        });
        const write = repo.remove({ rkey: "missing" });
        yield* sql`UPDATE pds_repo SET cid = 'orphan'`;
        expect(yield* Effect.flip(repo.snapshot)).toMatchObject({
          reason: "MissingHead",
        });
        expect(yield* Effect.flip(write)).toMatchObject({
          reason: "MissingHead",
        });
        yield* sql`UPDATE pds_repo SET cid = NULL, car = X'01'`;
        expect(yield* Effect.flip(repo.snapshot)).toMatchObject({
          reason: "MissingHead",
        });
        yield* sql`DELETE FROM pds_repo`;
        expect(yield* Effect.flip(repo.snapshot)).toMatchObject({
          reason: "MissingHead",
        });
        yield* sql`DROP TABLE pds_repo`;
        expect(yield* Effect.flip(repo.snapshot)).toMatchObject({
          reason: "OperationFailed",
          cause: { _tag: "SqlError" },
        });
      }).pipe(withRepoDatabase(":memory:")),
    ),
  ));

it("refuses to initialize an empty head over retained repository events", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const config = {
          database: directory + "/alice.sqlite",
          did: aliceDid,
          key: yield* signingKey,
          token: aliceToken,
        };

        yield* Effect.scoped(
          Effect.flatMap(start(config), (origin) =>
            create(origin, config, "First post"),
          ),
        );

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const reopen = Layer.build(PdsRepository.layer(config));
          yield* sql`UPDATE pds_repo SET cid = NULL, car = NULL`;
          expect(yield* Effect.flip(reopen)).toMatchObject({
            reason: "MissingHead",
          });
          yield* sql`DELETE FROM pds_repo`;
          expect(yield* Effect.flip(reopen)).toMatchObject({
            reason: "MissingHead",
          });
          expect(yield* sql`SELECT id FROM pds_repo`).toHaveLength(0);
          expect(yield* sql`SELECT seq FROM pds_repo_event`).toHaveLength(1);
        }).pipe(withRepoDatabase(config.database));
      }),
    ),
  ));

it("rejects a text CAR in a legacy repository before returning a snapshot", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const key = yield* signingKey;
        yield* sql`CREATE TABLE pds_repo (id INTEGER PRIMARY KEY, did TEXT, signer TEXT, cid TEXT, car BLOB)`;

        const state = yield* Layer.build(
          PdsRepository.layer({ did: aliceDid, key }),
        );

        const repo = Context.get(state, PdsRepository);
        yield* sql`UPDATE pds_repo SET cid = 'head', car = 'not bytes'`;

        expect(yield* Effect.flip(repo.snapshot)).toMatchObject({
          _tag: "PdsRepositoryError",
          reason: "OperationFailed",
          cause: { _tag: "SchemaError" },
        });
      }).pipe(withRepoDatabase(":memory:")),
    ),
  ));
