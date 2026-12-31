import { Secp256k1Keypair } from "@atproto/crypto";
import {
  Repo as ReferenceRepo,
  MemoryBlockstore,
  verifyDiffCar,
  verifyRepoCar,
} from "@atproto/repo";
import {
  BunFileSystem,
  BunHttpServer,
  BunServices,
} from "@effect/platform-bun";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import {
  Car,
  SignedRepo,
  Syntax,
  Repo,
  XrpcServer,
  XrpcClient,
  type Xrpc,
} from "@effect-atproto/core";
import { getRecord, listRecords, type TextPost } from "@repo/domain/Post";
import { subscribeRepos, type Commit } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Config,
  Context,
  Option,
  Data,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Latch,
  Layer,
  Redacted,
  Stream,
  String as Text,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { Socket } from "effect/socket";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SqlClient } from "effect/sql";
import { crashAccounts, crashKey } from "./support/crashAccounts.js";
import { assert, expect, it } from "vitest";
import {
  createRecord,
  putRecord,
  PostCollection,
} from "../src/pds/Contract.js";
import { localSession } from "../src/pds/LocalSession.js";
import { PdsHost, PdsRepository } from "../src/pds/Repository.js";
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

const aliceDid = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa" as const;
const bobDid = "did:web:localhost%3a9002" as const;
const aliceToken = Text.repeat("a", 64);
const bobToken = Text.repeat("b", 64);

const isCommit =
  Data.taggedEnum<Xrpc.SubscriptionMessage<typeof subscribeRepos>>().$is(
    "#commit",
  );

interface TestPds {
  readonly database: string;
  readonly did: Syntax.Did;
  readonly handle?: string;
  readonly key: Secp256k1Keypair;
  readonly token: string;
}

const repositoryLayer = (config: Pick<TestPds, "did" | "key" | "handle">) =>
  PdsRepository.layer(config).pipe(
    Layer.provide(
      SignedRepo.Signer.layerFromKeypair({
        accountDid: config.did,
        keypair: config.key,
      }),
    ),
  );

const start = Effect.fnUntraced(function* (
  config: TestPds,
  verifier?: Layer.Layer<XrpcServer.AccountVerifier>,
  others: ReadonlyArray<TestPds> = [],
) {
  const accounts = [config, ...others] as const;

  const accountVerifier =
    verifier ??
    localSession(
      Arr.map(accounts, ({ did, token }) => ({
        did,
        token: Redacted.make(token),
      })),
    );

  const state = PdsHost.layer(accounts).pipe(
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
  XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  Socket.layerWebSocketConstructorGlobal,
);

function post(text: string): TextPost {
  return { $type: PostCollection, text, createdAt: "2026-12-17T00:00:00.000Z" };
}

interface WriteOptions {
  rkey?: Syntax.Tid;
  swapCommit?: string;
}

function create(
  origin: string,
  {
    did,
    token,
  }: { readonly did: Syntax.AtIdentifier; readonly token?: string },
  text: string,
  rkey?: string,
  swapCommit?: string,
) {
  const writeOptions: WriteOptions = {};

  if (rkey !== undefined) writeOptions.rkey = Syntax.Tid.make(rkey);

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
            XrpcClient.subscribe(subscribeRepos, {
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
          XrpcClient.subscribe(subscribeRepos, {
            origin: aliceOrigin,
            params: { cursor: 0 },
          }).pipe(
            Stream.filter(isCommit),
            Stream.tap(({ payload }) => Deferred.succeed(firstAlice, payload)),
            Stream.take(2),
            Stream.runCollect,
          ),
        );

        const aliceCommit = yield* Deferred.await(firstAlice);

        const bobMessages = yield* XrpcClient.subscribe(subscribeRepos, {
          origin: bobOrigin,
          params: { cursor: 0 },
        }).pipe(Stream.filter(isCommit), Stream.take(1), Stream.runCollect);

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

        const replay = yield* XrpcClient.subscribe(subscribeRepos, {
          origin: reopened,
          params: { cursor: 1 },
        }).pipe(Stream.filter(isCommit), Stream.take(2), Stream.runCollect);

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

        const events = yield* XrpcClient.subscribe(subscribeRepos, {
          origin,
          params: { cursor: 0 },
        }).pipe(Stream.filter(isCommit), Stream.take(3), Stream.runCollect);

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

        const open = (did: Syntax.Did) =>
          Layer.build(repositoryLayer({ did, key }));

        const state = yield* open(aliceDid);
        const repo = Context.get(state, PdsRepository);
        expect(Option.isNone(yield* repo.snapshot)).toBe(true);
        expect(yield* Effect.flip(open(bobDid))).toMatchObject({
          _tag: "PdsRepositoryError",
          reason: "BindingMismatch",
        });
        const rotated = yield* signingKey;

        const reopen = Layer.build(
          repositoryLayer({ did: aliceDid, key: rotated }),
        );

        expect(yield* Effect.flip(reopen)).toMatchObject({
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
        yield* sql`UPDATE pds_repo SET cid = NULL, block_count = 1`;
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

          const reopen = Layer.build(repositoryLayer(config));
          yield* sql`UPDATE pds_repo SET cid = NULL, block_count = 0`;
          expect(yield* Effect.flip(reopen)).toMatchObject({
            reason: "MissingHead",
          });
          yield* sql`DELETE FROM pds_repo`;
          expect(yield* Effect.flip(reopen)).toMatchObject({
            reason: "MissingHead",
          });
          expect(yield* sql`SELECT did FROM pds_repo`).toHaveLength(0);
          expect(yield* sql`SELECT seq FROM pds_repo_event`).toHaveLength(1);
        }).pipe(withRepoDatabase(config.database));
      }),
    ),
  ));

// https://atproto.com/specs/event-stream#sequence-numbers — one cursor per host.
it("isolates grants, keys and records while two repositories share a restartable stream", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const directory = yield* FileSystem.FileSystem.use((fs) =>
          fs.makeTempDirectoryScoped(),
        );

        const database = directory + "/shared.sqlite";

        const alice = {
          database,
          did: aliceDid,
          handle: "alice.test",
          key: yield* signingKey,
          token: aliceToken,
        } as const;

        const bob = {
          database,
          did: bobDid,
          handle: "bob.test",
          key: yield* signingKey,
          token: bobToken,
        } as const;

        const rkey = "3jui7kd2z2y2e";

        const first = yield* Effect.scoped(
          Effect.gen(function* () {
            const origin = yield* start(alice, undefined, [bob]);

            yield* Effect.forEach(
              [bob.did, bob.handle] as const,
              Effect.fnUntraced(function* (repo) {
                const denied = yield* Effect.flip(
                  create(
                    origin,
                    { did: repo, token: alice.token },
                    "Foreign",
                    rkey,
                  ),
                );

                expect(denied).toMatchObject({
                  status: 403,
                  reason: { code: "Forbidden" },
                });
              }),
              { discard: true },
            );

            return yield* Effect.all(
              {
                alice: create(origin, alice, "Alice", rkey),
                bob: create(origin, bob, "Bob", rkey),
              },
              { concurrency: 2 },
            );
          }),
        );

        const origin = yield* start(bob, undefined, [alice]);
        const client = yield* XrpcClient.Client;

        yield* Effect.forEach(
          [
            [alice.handle, first.alice, "Alice"],
            [bob.did, first.bob, "Bob"],
          ] as const,
          Effect.fnUntraced(function* ([repo, receipt, text]) {
            expect(
              yield* client.query(getRecord, {
                origin,
                params: { repo, collection: PostCollection, rkey },
              }),
            ).toEqual({
              uri: receipt.uri,
              cid: receipt.cid,
              value: post(text),
            });
          }),
          { discard: true },
        );

        const third = yield* create(
          origin,
          alice,
          "Again",
          "3jui7kd2z2y2f",
          first.alice.commit.cid,
        );

        const events = yield* XrpcClient.subscribe(subscribeRepos, {
          origin,
          params: { cursor: 1 },
        }).pipe(Stream.filter(isCommit), Stream.take(3), Stream.runCollect);

        expect(Arr.map(events, ({ payload }) => payload.seq)).toEqual([
          1, 2, 3,
        ]);

        const commits = Arr.map(events, ({ payload }) => payload);
        const a = Arr.findFirst(commits, (commit) => commit.repo === aliceDid);
        const b = Arr.findFirst(commits, (commit) => commit.repo === bobDid);

        if (Option.isNone(a) || Option.isNone(b))
          assert.fail("Expected commits from both accounts.");

        yield* verify(a.value, alice, rkey, "Alice");
        yield* verify(b.value, bob, rkey, "Bob");
        expect(String(commits[2]?.commit)).toBe(third.commit.cid);
        expect(commits[2]?.since).toBe(first.alice.commit.rev);
      }),
    ),
  ));

it("retains a shared record block until the last path is deleted", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const config = { did: aliceDid, key: yield* signingKey };
        const context = yield* Layer.build(repositoryLayer(config));
        const repo = Context.get(context, PdsRepository);
        const a = "3jui7kd2z2y2e";
        const b = "3jui7kd2z2y2f";
        const record = yield* repo.create(post("Shared"), a);
        const duplicate = yield* repo.create(post("Shared"), b);
        expect(duplicate.cid).toBe(record.cid);

        const blocks = sql`SELECT cid FROM pds_repo_block WHERE did = ${aliceDid} AND cid = ${record.cid}`;
        expect(yield* blocks).toHaveLength(1);
        yield* repo.remove({ rkey: a });
        expect(yield* blocks).toHaveLength(1);
        expect(yield* repo.getRecord(b)).toMatchObject(
          Option.some({ cid: record.cid }),
        );
        yield* repo.remove({ rkey: b });
        expect(yield* blocks).toHaveLength(0);
        expect(yield* repo.getRecord(b)).toEqual(Option.none());
      }).pipe(withRepoDatabase(":memory:")),
    ),
  ));

it("rejects conflicting host bindings without partially provisioning the database", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const alice = {
          did: aliceDid,
          key: yield* signingKey,
          handle: "alice.test",
        };

        const bob = { did: bobDid, key: yield* signingKey, handle: "bob.test" };

        const collision = Layer.build(
          PdsHost.layer([alice, { ...bob, handle: "ALICE.TEST" }]),
        );

        expect(yield* Effect.flip(collision)).toMatchObject({
          reason: "BindingMismatch",
        });

        // A failed provisioning transaction must leave no Alice binding behind.
        yield* Layer.build(PdsHost.layer([bob]));

        const wrongKey = Layer.build(
          PdsHost.layer([alice, { ...bob, key: alice.key }]),
        );

        expect(yield* Effect.flip(wrongKey)).toMatchObject({
          reason: "BindingMismatch",
        });
        const expanded = Layer.build(PdsHost.layer([alice, bob]));

        expect(yield* Effect.flip(expanded)).toMatchObject({
          reason: "BindingMismatch",
        });

        const incomplete = Layer.build(PdsHost.layer([alice]));

        expect(yield* Effect.flip(incomplete)).toMatchObject({
          reason: "BindingMismatch",
        });
      }).pipe(withRepoDatabase(":memory:")),
    ),
  ));

it("rejects a bearer credential shared by two accounts", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const alice = {
          database: ":memory:",
          did: aliceDid,
          key: yield* signingKey,
          token: aliceToken,
        };

        const bob = { ...alice, did: bobDid, key: yield* signingKey };

        const origin = yield* start(alice, undefined, [bob]);

        expect(
          yield* Effect.flip(create(origin, alice, "Ambiguous")),
        ).toMatchObject({ status: 401 });
      }),
    ),
  ));

// Linux reports process-wide resident memory, including native SQLite allocations.
const sampleMemory = Effect.fnUntraced(function* (
  large: boolean,
  phase: string,
) {
  if (!large) return;

  const fs = yield* FileSystem.FileSystem;

  if (!(yield* fs.exists("/proc/self/status"))) {
    yield* Effect.logInfo(phase, "RSS sampling requires Linux procfs.");

    return;
  }

  const status = yield* fs.readFileString("/proc/self/status");

  const counters = Arr.filter(
    Text.split(status, "\n"),
    (line) =>
      Text.startsWith(line, "VmRSS:") || Text.startsWith(line, "VmHWM:"),
  );

  yield* Effect.logInfo(phase, counters);
});

const hostAt = (
  filename: string,
  accounts: Parameters<typeof PdsHost.layer>[0],
) =>
  Layer.build(
    PdsHost.layer(accounts).pipe(
      Layer.provide(SqliteClient.layer({ filename })),
    ),
  ).pipe(Effect.map((context) => Context.get(context, PdsHost)));

const history = (host: PdsHost["Service"], count: number) =>
  host.events(0).pipe(
    Stream.take(count),
    Stream.map(({ seq, repo, commit }) => ({ seq, repo, cid: String(commit) })),
    Stream.runCollect,
  );

const seedPosts = (
  repo: PdsRepository["Service"],
  batches: number,
  size: number,
) => {
  const content = Text.repeat("👨‍👩‍👧‍👦", 105);

  return Effect.forEach(
    Arr.range(1, batches),
    (batch) =>
      repo.applyWrites(
        Arr.makeBy(
          size,
          (index) =>
            ({
              $type: "com.atproto.repo.applyWrites#create",
              collection: PostCollection,
              value: post(content + String(batch * size + index)),
            }) as const,
        ),
      ),
    { discard: true },
  );
};

const verifyExport = Effect.fnUntraced(function* (
  host: PdsHost["Service"],
  account: Pick<TestPds, "did" | "key">,
  head: string,
  count: number,
) {
  const repo = yield* Effect.fromOption(host.resolve(account.did));
  const bytes = yield* Effect.fromOption(yield* repo.snapshot);

  const verified = yield* reference(() =>
    verifyRepoCar(bytes, account.did, account.key.did()),
  );

  expect(verified.commit.cid.toString()).toBe(head);
  expect(verified.creates).toHaveLength(count);

  return bytes.length;
});

it("restores a host with both signed repositories and resumes its event sequence", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const large = yield* Config.Boolean("PDS_LARGE_TEST").pipe(
        Config.withDefault(false),
      );

      const batches = large ? 35 : 1;
      const size = large ? 200 : 3;
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const backup = directory + "/backup.sqlite";
      const restored = directory + "/restored.sqlite";
      const alice = { did: aliceDid, key: yield* signingKey };
      const bob = { did: bobDid, key: yield* signingKey };

      const openHost = (filename: string) => hostAt(filename, [alice, bob]);

      const rkey = "3jui7kd2z2y2e";

      const saved = yield* Effect.gen(function* () {
        const host = yield* openHost(directory + "/source.sqlite");
        const first = yield* Effect.fromOption(host.resolve(aliceDid));
        const second = yield* Effect.fromOption(host.resolve(bobDid));

        yield* sampleMemory(large, "empty");
        yield* seedPosts(first, batches, size);

        const a = yield* first.create(post("Alice"), rkey);
        const b = yield* second.create(post("Bob"), rkey);
        yield* sampleMemory(large, "populated");
        const events = yield* history(host, batches + 2);
        yield* host.backup(backup);
        yield* sampleMemory(large, "backup");
        yield* Effect.flip(host.backup(backup));
        yield* first.remove({ rkey });

        return { a, b, events };
      }).pipe(Effect.scoped);

      yield* fs.copyFile(backup, restored);

      const latest = yield* Effect.gen(function* () {
        const host = yield* openHost(restored);
        const first = yield* Effect.fromOption(host.resolve(aliceDid));
        const second = yield* Effect.fromOption(host.resolve(bobDid));

        yield* sampleMemory(large, "reopened");
        expect(yield* first.getRecord(rkey)).toMatchObject(
          Option.some({ cid: saved.a.cid, value: post("Alice") }),
        );
        expect(yield* second.getRecord(rkey)).toMatchObject(
          Option.some({ cid: saved.b.cid, value: post("Bob") }),
        );
        const page = yield* first.listRecords(2);
        expect(page.records).toHaveLength(2);
        expect(page.cursor).toBeDefined();
        const next = yield* first.listRecords(2, page.cursor);
        expect(next.records).toHaveLength(2);
        expect(next.records[0]?.uri).not.toBe(page.records[1]?.uri);
        yield* sampleMemory(large, "point and page reads");

        const removed = yield* first.remove({
          rkey,
          swapCommit: saved.a.commit.cid,
          swapRecord: saved.a.cid,
        });

        yield* sampleMemory(large, "delete");
        expect(yield* first.getRecord(rkey)).toEqual(Option.none());
        const replay = yield* history(host, batches + 3);
        expect(Arr.dropRight(replay, 1)).toEqual(saved.events);
        expect(Arr.last(replay)).toEqual(
          Option.some({
            seq: batches + 3,
            repo: aliceDid,
            cid: removed.commit?.cid,
          }),
        );

        assert.isDefined(removed.commit);

        return removed.commit;
      }).pipe(Effect.scoped);

      yield* Effect.gen(function* () {
        const host = yield* openHost(restored);

        const bytes = yield* verifyExport(
          host,
          alice,
          latest.cid,
          batches * size,
        );

        yield* verifyExport(host, bob, saved.b.commit.cid, 1);
        expect(bytes).toBeGreaterThan(large ? 16 * 1024 * 1024 : 0);

        if (large) yield* Effect.logInfo("export", { bytes });

        yield* sampleMemory(large, "full exports and verification");
      }).pipe(Effect.scoped);
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  ));

it("refuses to collect a shared block when its index lost a path", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const alice = { did: aliceDid, key: yield* signingKey };
        const context = yield* Layer.build(repositoryLayer(alice));
        const repo = Context.get(context, PdsRepository);
        const a = "3jui7kd2z2y2e";
        const b = "3jui7kd2z2y2f";
        const shared = yield* repo.create(post("same"), a);
        yield* repo.create(post("same"), b);
        yield* sql`DELETE FROM pds_repo_record WHERE path = ${PostCollection + "/" + b}`;

        expect(yield* Effect.flip(repo.listRecords(10))).toMatchObject({
          reason: "MissingHead",
        });
        expect(yield* Effect.flip(repo.remove({ rkey: a }))).toMatchObject({
          reason: "MissingHead",
        });
        expect(
          yield* sql`SELECT cid FROM pds_repo_block WHERE cid = ${shared.cid}`,
        ).toHaveLength(1);
        expect(yield* sql`SELECT seq FROM pds_repo_event`).toHaveLength(2);

        // A damaged backup might still claim that its index is current.
        yield* sql`UPDATE pds_repo SET index_dirty = 0`;
        expect(
          yield* Effect.flip(Layer.build(repositoryLayer(alice))),
        ).toMatchObject({ reason: "MissingHead" });
      }).pipe(withRepoDatabase(":memory:")),
    ),
  ));

it("rejects adding an account from another connection while a host is live", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;

        const filename =
          (yield* fs.makeTempDirectoryScoped()) + "/bound.sqlite";

        const alice = { did: aliceDid, key: yield* signingKey };
        const bob = { did: bobDid, key: yield* signingKey };
        const host = yield* hostAt(filename, [alice]);

        expect(
          yield* Effect.flip(hostAt(filename, [alice, bob])),
        ).toMatchObject({ reason: "BindingMismatch" });

        const standalone = repositoryLayer(bob).pipe(
          Layer.provide(SqliteClient.layer({ filename })),
        );

        expect(yield* Effect.flip(Layer.build(standalone))).toMatchObject({
          _tag: "SqlError",
        });

        const repo = yield* Effect.fromOption(host.resolve(aliceDid));
        yield* repo.create(post("still bound"));
        expect(yield* history(host, 1)).toMatchObject([
          { seq: 1, repo: aliceDid },
        ]);
        yield* hostAt(filename, [alice]);
      }),
    ),
  ));

it.each([true, false])(
  "reports a conflict when the old head disappears during staging (swap %s)",
  (pinned) =>
    run(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;

          const filename =
            (yield* fs.makeTempDirectoryScoped()) + "/race.sqlite";

          const alice = { did: aliceDid, key: yield* signingKey };
          const host = yield* hostAt(filename, [alice]);
          const peer = yield* hostAt(filename, [alice]);
          const second = yield* Effect.fromOption(peer.resolve(aliceDid));
          const rkey = "3jui7kd2z2y2e";
          const seed = yield* second.create(post("seed"), rkey);
          const started = yield* Latch.make();
          const resume = yield* Latch.make();

          const signers = yield* Layer.build(
            SignedRepo.Signer.layerFromKeypair({
              accountDid: aliceDid,
              keypair: alice.key,
            }),
          );

          const signer = Context.get(signers, SignedRepo.Signer);

          const paused = SignedRepo.Signer.layer({
            ...signer,
            sign: (bytes) =>
              started.open.pipe(
                Effect.andThen(resume.await),
                Effect.andThen(signer.sign(bytes)),
              ),
          });

          const writer = yield* Layer.build(
            PdsRepository.layer(alice).pipe(
              Layer.provide([paused, SqliteClient.layer({ filename })]),
            ),
          );

          const first = Context.get(writer, PdsRepository);

          // Moving a leaf needs the original bytes after signing to build the diff.
          // A competing write can collect those bytes during the signing callback.
          const stale = yield* Effect.forkChild(
            first
              .applyWrites(
                [
                  {
                    $type: "com.atproto.repo.applyWrites#delete",
                    collection: PostCollection,
                    rkey: Syntax.RecordKey.make(rkey),
                  },
                  {
                    $type: "com.atproto.repo.applyWrites#create",
                    collection: PostCollection,
                    rkey: Syntax.Tid.make("3jui7kd2z2y2f"),
                    value: post("seed"),
                  },
                ],
                pinned ? seed.commit.cid : undefined,
              )
              .pipe(Effect.flip),
          );

          yield* started.await;

          const winner = yield* second.put(post("winner"), {
            rkey,
            swapCommit: seed.commit.cid,
          });

          yield* resume.open;

          expect(yield* Fiber.join(stale)).toMatchObject({
            _tag: "PdsWriteRejected",
            code: pinned ? "InvalidSwap" : "RepoBusy",
          });
          expect(yield* first.getRecord(rkey)).toMatchObject(
            Option.some({ cid: winner.cid }),
          );
          expect(Arr.last(yield* history(host, 2))).toEqual(
            Option.some({ seq: 2, repo: aliceDid, cid: winner.commit.cid }),
          );
        }),
      ),
    ),
);

const killWriter = Effect.fnUntraced(function* (
  filename: string,
  phase: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const writer = yield* spawner.spawn(
    ChildProcess.make("bun", ["test/support/CrashWriter.ts"], {
      env: { CRASH_DATABASE: filename, CRASH_PHASE: phase },
      extendEnv: true,
      forceKillAfter: "2 seconds",
      stderr: "inherit",
    }),
  );

  const ready = yield* writer.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runHead,
  );

  expect(ready).toEqual(Option.some(phase));
  yield* writer.kill({ killSignal: "SIGKILL" });
  expect(yield* writer.exitStatus).toMatchObject({
    _tag: "Signaled",
    signal: "SIGKILL",
  });
});

it.each(["before", "after"])(
  "recovers both heads and the event sequence after writer death %s commit",
  (phase) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;

        const filename =
          (yield* fs.makeTempDirectoryScoped()) + "/crash.sqlite";

        const [alice, bob] = crashAccounts;

        const initial = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* hostAt(filename, crashAccounts);
            const a = yield* Effect.fromOption(host.resolve(alice.did));
            const b = yield* Effect.fromOption(host.resolve(bob.did));
            yield* a.create(post("initial"), crashKey);
            yield* b.create(post("peer"), crashKey);

            return yield* history(host, 2);
          }),
        );

        yield* killWriter(filename, phase);
        const host = yield* hostAt(filename, crashAccounts);
        const a = yield* Effect.fromOption(host.resolve(alice.did));
        const b = yield* Effect.fromOption(host.resolve(bob.did));
        const expected = phase === "before" ? "initial" : "updated";

        expect(yield* a.getRecord(crashKey)).toMatchObject(
          Option.some({ value: post(expected) }),
        );
        expect(yield* b.getRecord(crashKey)).toMatchObject(
          Option.some({ value: post("peer") }),
        );

        const next = yield* b.create(post("next"));
        const count = phase === "before" ? 3 : 4;
        const replay = yield* history(host, count);

        expect(Arr.take(replay, 2)).toEqual(initial);
        expect(Arr.last(replay)).toEqual(
          Option.some({ seq: count, repo: bob.did, cid: next.commit.cid }),
        );

        const aliceHead = phase === "before" ? initial[0] : replay[2];
        assert.isDefined(aliceHead);
        expect(aliceHead.repo).toBe(alice.did);

        yield* verifyExport(host, alice, aliceHead.cid, 1);
        yield* verifyExport(host, bob, next.commit.cid, 2);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    ),
);
