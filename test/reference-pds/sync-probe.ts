import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  Array as Arr,
  Data,
  DateTime,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
  Stream,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { Socket } from "effect/socket";
import {
  Car,
  Lexicon,
  Identity,
  LexCbor,
  Repo,
  SignedRepo,
  Sync,
  Syntax,
  XrpcClient,
} from "../../packages/core/dist/index.js";
import { startReferencePds } from "./reference-pds.ts";

class FixtureFailure extends Data.TaggedError("ReferencePdsFailure")<{
  readonly cause: unknown;
}> {}

const fixtureCall = <A>(run: (signal: AbortSignal) => PromiseLike<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new FixtureFailure({ cause }),
  });

const collection = "app.bsky.feed.post";
const rkey = Syntax.Tid.make("3lt72uct3d22a");

const Session = Schema.Struct({ accessJwt: Schema.String });

const Created = Schema.Struct({
  cid: Syntax.Cid,
  commit: Schema.Struct({ cid: Syntax.Cid, rev: Syntax.Tid }),
});

const posts = Lexicon.collection(collection, {
  key: "tid",
  fields: { text: Schema.String, createdAt: Syntax.Datetime },
});

const { getRecord, listRecords, createRecord, putRecord, deleteRecord } =
  Repo.endpoints(posts);

const login = Effect.fn("ReferencePds.login")(function* ({
  account,
  origin,
  password,
}: Awaited<ReturnType<typeof startReferencePds>>) {
  const did = yield* Schema.decodeUnknownEffect(Syntax.Did)(account.did);
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);

  const signIn = yield* HttpClientRequest.post(
    `${origin}/xrpc/com.atproto.server.createSession`,
  ).pipe(HttpClientRequest.bodyJson({ identifier: account.handle, password }));

  const { accessJwt } = yield* http
    .execute(signIn)
    .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Session)));

  return { did, accessJwt };
});

const seed = Effect.fn("ReferencePds.seed")(function* (
  fixture: Awaited<ReturnType<typeof startReferencePds>>,
) {
  const { origin } = fixture;
  const { did, accessJwt } = yield* login(fixture);

  const record = {
    $type: collection,
    text: "One post from the reference PDS",
    langs: ["en"],
    futureField: { version: 1 },
    createdAt: DateTime.formatIso(yield* DateTime.now),
  } as const;

  const xrpc = yield* XrpcClient.Client;

  const created = yield* xrpc
    .procedure(createRecord, {
      origin,
      input: { repo: did, collection, rkey, record },
    })
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        headers: { authorization: `Bearer ${accessJwt}` },
      }),
      Effect.flatMap(Schema.decodeUnknownEffect(Created)),
    );

  return { did, created, record, accessJwt };
});

const checkSyncReads = Effect.fn("ReferencePds.checkSyncReads")(function* (
  fixture: Awaited<ReturnType<typeof startReferencePds>>,
  did: Syntax.Did,
  head: SignedRepo.Head,
) {
  const { origin } = fixture;
  const xrpc = yield* XrpcClient.Client;

  const latest = yield* xrpc.query(Sync.getLatestCommit, {
    origin,
    params: { did },
  });

  assert.deepEqual(latest, {
    cid: head.cid.toString(),
    rev: head.rev,
  });

  const status = yield* xrpc.query(Sync.getRepoStatus, {
    origin,
    params: { did },
  });

  assert.deepEqual(status, { did, active: true, rev: latest.rev });

  const bob = yield* fixtureCall(() => fixture.createAccount("bob"));

  const inactiveDid = yield* Schema.decodeUnknownEffect(Syntax.Did)(
    bob.account.did,
  );

  yield* fixtureCall(() =>
    fixture.pds.ctx.accountManager.deactivateAccount(inactiveDid),
  );
  const inactive = { origin, params: { did: inactiveDid } };

  const description = yield* Effect.flip(
    xrpc.query(Repo.describeRepo, { origin, params: { repo: inactiveDid } }),
  );

  assert.ok(Predicate.isTagged(description, "XrpcRemoteError"));
  assert.equal(description.status, 400);
  assert.equal(description.reason._tag, "Undeclared");
  assert.equal(description.reason.code, "RepoDeactivated");

  const hosting = yield* xrpc.query(Sync.getRepoStatus, inactive);
  assert.deepEqual(hosting, {
    did: inactiveDid,
    active: false,
    status: "deactivated",
  });

  const unavailable = yield* Effect.flip(
    xrpc.query(Sync.getLatestCommit, inactive),
  );

  assert.ok(Predicate.isTagged(unavailable, "XrpcRemoteError"));
  assert.equal(unavailable.status, 400);
  assert.equal(unavailable.reason._tag, "Declared");
  assert.equal(unavailable.reason.code, "RepoDeactivated");

  const firstPage = yield* xrpc.query(Sync.listRepos, {
    origin,
    params: { limit: 1 },
  });

  assert.ok(firstPage.cursor);

  const secondPage = yield* xrpc.query(Sync.listRepos, {
    origin,
    params: { limit: 1, cursor: firstPage.cursor },
  });

  assert.deepEqual(firstPage.repos, [
    { did, head: latest.cid, rev: latest.rev, active: true },
  ]);
  assert.equal(secondPage.repos.length, 1);
  assert.equal(secondPage.repos[0]?.did, inactiveDid);
  assert.equal(secondPage.repos[0].active, false);
  assert.equal(secondPage.repos[0].status, "deactivated");

  return inactiveDid;
});

// https://atproto.com/specs/blob#blob-lifecycle
const checkBlob = Effect.fn("ReferencePds.checkBlob")(function* (
  { origin, pds }: Awaited<ReturnType<typeof startReferencePds>>,
  did: Syntax.Did,
  accessJwt: string,
) {
  const xrpc = yield* XrpcClient.Client;

  const auth = Effect.provideService(FetchHttpClient.RequestInit, {
    headers: { authorization: `Bearer ${accessJwt}` },
  });

  const bytes = Uint8Array.of(1, 2, 3);
  const contentType = "application/octet-stream";

  const { blob } = yield* xrpc
    .procedure(Repo.uploadBlob, {
      origin,
      input: { body: Stream.make(bytes), contentType },
    })
    .pipe(auth);

  const cid = blob.ref.$link;
  assert.equal(
    cid,
    "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe",
  );
  assert.equal(blob.mimeType, contentType);
  assert.equal(blob.size, bytes.length);

  const read = xrpc.query(Sync.getBlob, { origin, params: { did, cid } });

  const unavailable = Effect.gen(function* () {
    const error = yield* Effect.flip(read);
    assert.ok(Predicate.isTagged(error, "XrpcRemoteError"));
    assert.equal(error.reason._tag, "Declared");
    assert.equal(error.reason.code, "BlobNotFound");
  });

  yield* unavailable;

  const { tempKey } = yield* fixtureCall(() =>
    pds.ctx.actorStore.read(did, ({ repo }) =>
      repo.db.db
        .selectFrom("blob")
        .select("tempKey")
        .where("cid", "=", cid)
        .executeTakeFirstOrThrow(),
    ),
  );

  assert.ok(tempKey);

  const staged = fixtureCall(() =>
    pds.ctx.actorStore.read(did, ({ repo }) => repo.blobstore.hasTemp(tempKey)),
  );

  assert.equal(yield* staged, true);

  const files = Lexicon.collection("com.example.file", {
    key: Schema.Literal("self"),
    fields: {
      file: Lexicon.blob({ accept: [contentType], maxSize: bytes.length }),
    },
  });

  const records = Repo.endpoints(files);
  const target = { repo: did, collection: files.nsid, rkey: "self" } as const;

  const head = xrpc.query(Sync.getLatestCommit, { origin, params: { did } });

  const post = xrpc.query(getRecord, {
    origin,
    params: { repo: did, collection, rkey },
  });

  const before = yield* head;
  const original = yield* post;
  const value = { ...original.value, text: "Published with a file" };

  const publish = (file: Lexicon.BlobRef) =>
    xrpc
      .procedure(Repo.applyWrites, {
        origin,
        input: {
          repo: did,
          validate: false,
          swapCommit: before.cid,
          writes: [
            {
              $type: "com.atproto.repo.applyWrites#update",
              collection,
              rkey,
              value,
            },
            {
              $type: "com.atproto.repo.applyWrites#create",
              collection: files.nsid,
              rkey: target.rkey,
              value: { $type: files.nsid, file },
            },
          ],
        },
      })
      .pipe(auth);

  // The stock PDS checks stored metadata after it has indexed the post edit.
  const reject = Effect.fnUntraced(function* (
    file: Lexicon.BlobRef,
    code: string,
  ) {
    const error = yield* Effect.flip(publish(file));
    assert.ok(Predicate.isTagged(error, "XrpcRemoteError"));
    assert.equal(error.reason.code, code);
  });

  yield* reject({ ...blob, mimeType: "image/png" }, "InvalidMimeType");
  yield* reject({ ...blob, size: blob.size + 1 }, "InvalidSize");
  assert.deepEqual(yield* head, before);
  assert.deepEqual(yield* post, original);
  yield* unavailable;

  const published = yield* publish(blob);

  assert.deepEqual(
    Arr.map(published.results ?? [], (item) => item.$type),
    [
      "com.atproto.repo.applyWrites#updateResult",
      "com.atproto.repo.applyWrites#createResult",
    ],
  );
  assert.deepEqual((yield* post).value, value);
  assert.equal(yield* staged, false);
  yield* reject(blob, "InvalidSwap");
  assert.deepEqual(yield* head, published.commit);

  const stored = yield* xrpc.query(records.getRecord, {
    origin,
    params: target,
  });

  assert.deepEqual(stored.value.file, blob);

  const download = yield* read;
  assert.equal(download.contentType, contentType);
  assert.equal(download.contentLength, bytes.length);
  assert.deepEqual(
    Buffer.concat(yield* Stream.runCollect(download.body)),
    Buffer.from(bytes),
  );

  const remove = xrpc
    .procedure(records.deleteRecord, { origin, input: target })
    .pipe(auth, Effect.andThen(unavailable));

  return { cid, remove };
});

// Node owns the stock PDS and its native SQLite driver. The demo uses Bun.
const mixedReplay = Effect.fn("ReferencePds.mixedReplay")(function* (
  fixture: Awaited<ReturnType<typeof startReferencePds>>,
) {
  const { origin, plcUrl } = fixture;
  const { did, accessJwt } = yield* login(fixture);
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);

  const document = yield* http
    .get(plcUrl + "/" + did)
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Identity.DidDocument)),
    );

  assert.equal(document.id, did);
  const [signingKey] = Identity.signingKeys(document);
  assert.ok(signingKey);

  const input = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Unknown),
  )({
    origin,
    did,
    signingKey,
    accessJwt,
  });

  const { stdout } = yield* fixtureCall((signal) => {
    const child = promisify(execFile)(
      "bun",
      ["--no-env-file", "run", "test/mixed-replay.ts"],
      { cwd: new URL("../../apps/appview/", import.meta.url), signal },
    );

    child.child.stdin?.end(input);

    return child;
  });

  yield* Effect.log(stdout);
});

const mixed = process.argv[2] === "--mixed";

const program = Effect.gen(function* () {
  const fixture = yield* Effect.acquireRelease(
    fixtureCall(startReferencePds),
    ({ close }) => fixtureCall(close).pipe(Effect.orDie),
  );

  if (mixed) return yield* mixedReplay(fixture);

  const { origin } = fixture;
  const { did, created, record, accessJwt } = yield* seed(fixture);
  const xrpc = yield* XrpcClient.Client;

  const handle = yield* Schema.decodeUnknownEffect(Syntax.Handle)(
    fixture.account.handle,
  );

  const resolved = yield* xrpc.query(Identity.resolveHandleQuery, {
    origin,
    params: { handle },
  });

  assert.equal(resolved.did, did);

  const description = yield* xrpc.query(Repo.describeRepo, {
    origin,
    params: { repo: resolved.did },
  });

  assert.equal(description.did, did);
  assert.equal(description.handle, handle);
  assert.equal(description.handleIsCorrect, true);
  assert.equal(description.didDoc["id"], did);
  assert.ok(description.collections.includes(collection));

  const missingHandle = yield* Effect.flip(
    xrpc.query(Identity.resolveHandleQuery, {
      origin,
      params: { handle: "missing.test" },
    }),
  );

  assert.ok(Predicate.isTagged(missingHandle, "XrpcRemoteError"));
  assert.equal(missingHandle.status, 400);
  assert.equal(missingHandle.reason._tag, "Declared");
  assert.equal(missingHandle.reason.code, "HandleNotFound");

  const missingRepo = yield* Effect.flip(
    xrpc.query(Repo.describeRepo, { origin, params: { repo: "missing.test" } }),
  );

  assert.ok(Predicate.isTagged(missingRepo, "XrpcRemoteError"));
  assert.equal(missingRepo.status, 400);
  assert.equal(missingRepo.reason._tag, "Undeclared");
  assert.equal(missingRepo.reason.code, "RepoNotFound");

  const events = yield* XrpcClient.subscribe(Sync.subscribeRepos, {
    origin,
    params: { cursor: 0 },
  }).pipe(
    Stream.takeUntil(
      (event) =>
        Predicate.isTagged(event, "#commit") &&
        event.payload.commit.toString() === created.commit.cid,
    ),
    Stream.runCollect,
  );

  assert.ok(
    Arr.some(
      events,
      (event) =>
        Predicate.isTagged(event, "#identity") && event.payload.did === did,
    ),
  );
  assert.ok(
    Arr.some(
      events,
      (event) =>
        Predicate.isTagged(event, "#account") &&
        event.payload.did === did &&
        event.payload.active,
    ),
  );
  assert.ok(
    Arr.some(
      events,
      (event) =>
        Predicate.isTagged(event, "#sync") && event.payload.did === did,
    ),
  );

  const event = Option.getOrUndefined(Arr.last(events));

  assert.ok(
    Predicate.isTagged(event, "#commit"),
    "Expected the test record's commit",
  );
  const { payload: commit } = event;

  assert.equal(commit.repo, did);
  assert.equal(commit.rev, created.commit.rev);
  assert.equal(commit.commit.toString(), created.commit.cid);

  const op = Option.getOrUndefined(Arr.head(commit.ops));

  assert.ok(op?.action === "create" && op.cid !== null);
  assert.equal(op.path, `${collection}/${rkey}`);
  assert.equal(op.cid.toString(), created.cid);

  const diff = yield* Car.read(commit.blocks, { cborOnly: true });

  assert.equal(diff.roots[0]?.toString(), created.commit.cid);
  assert.ok(Option.isSome(diff.get(op.cid)));

  const download = yield* xrpc.query(Sync.getRepo, { origin, params: { did } });
  assert.equal(download.contentType, "application/vnd.ipld.car");

  const chunks = yield* Stream.runCollect(download.body);
  const repo = yield* SignedRepo.Repository;

  const snapshot = yield* repo.open({
    did,
    bytes: Option.some(Buffer.concat(chunks)),
    expectedCid: Option.some(created.commit.cid),
  });

  const stored = yield* snapshot.getRecord({ collection, rkey });

  assert.ok(Option.isSome(snapshot.head));
  assert.equal(snapshot.head.value.rev, commit.rev);
  assert.ok(Option.isSome(stored));
  assert.equal(stored.value.cid.toString(), created.cid);
  assert.deepEqual(
    yield* Schema.decodeEffect(LexCbor.from(posts.record))(stored.value.bytes),
    record,
  );

  const inactiveDid = yield* checkSyncReads(fixture, did, snapshot.head.value);

  const target = { repo: did, collection, rkey } as const;
  const read = yield* xrpc.query(getRecord, { origin, params: target });
  assert.deepEqual(read.value, record);

  const next = Syntax.Tid.make("3lt72uct3d22b");

  const batch = xrpc
    .procedure(Repo.applyWrites, {
      origin,
      input: {
        repo: did,
        swapCommit: created.commit.cid,
        writes: [
          { $type: "com.atproto.repo.applyWrites#delete", collection, rkey },
          {
            $type: "com.atproto.repo.applyWrites#create",
            collection,
            rkey: next,
            value: record,
          },
        ],
      },
    })
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        headers: { authorization: `Bearer ${accessJwt}` },
      }),
    );

  const moved = yield* batch;
  assert.deepEqual(
    Arr.map(moved.results ?? [], (item) => item.$type),
    [
      "com.atproto.repo.applyWrites#deleteResult",
      "com.atproto.repo.applyWrites#createResult",
    ],
  );

  const movedPost = yield* xrpc.query(getRecord, {
    origin,
    params: { ...target, rkey: next },
  });

  assert.deepEqual(movedPost.value, record);

  const other = { ...record, text: "A second record" };

  const auth = Effect.provideService(FetchHttpClient.RequestInit, {
    headers: { authorization: `Bearer ${accessJwt}` },
  });

  const second = yield* xrpc
    .procedure(createRecord, {
      origin,
      input: { ...target, record: other },
    })
    .pipe(auth);

  const page = { repo: did, collection, limit: 1 } as const;
  const first = yield* xrpc.query(listRecords, { origin, params: page });
  assert.ok(first.cursor);

  const last = yield* xrpc.query(listRecords, {
    origin,
    params: { ...page, cursor: first.cursor },
  });

  assert.deepEqual(
    Arr.map(first.records, (item) => item.uri),
    [movedPost.uri],
  );
  assert.deepEqual(
    Arr.map(last.records, (item) => item.uri),
    [second.uri],
  );

  const edit = { ...movedPost.value, text: "Edited through the Effect client" };
  const atNext = { ...target, rkey: next };

  const update = xrpc
    .procedure(putRecord, {
      origin,
      input: { ...atNext, record: edit, swapRecord: created.cid },
    })
    .pipe(auth);

  const updated = yield* update;

  const stale = yield* Effect.flip(
    xrpc
      .procedure(putRecord, {
        origin,
        input: { ...atNext, record, swapRecord: created.cid },
      })
      .pipe(auth),
  );

  assert.ok(Predicate.isTagged(stale, "XrpcRemoteError"));
  assert.equal(stale.status, 400);
  assert.equal(stale.reason._tag, "Declared");
  assert.equal(stale.reason.code, "InvalidSwap");
  const edited = yield* xrpc.query(getRecord, { origin, params: atNext });
  assert.deepEqual(edited.value, { ...record, text: edit.text });
  assert.equal(edited.cid, updated.cid);

  yield* xrpc
    .procedure(deleteRecord, {
      origin,
      input: { ...atNext, swapRecord: updated.cid },
    })
    .pipe(auth);

  const missing = yield* Effect.flip(
    xrpc.query(getRecord, { origin, params: atNext }),
  );

  assert.ok(Predicate.isTagged(missing, "XrpcRemoteError"));
  assert.equal(missing.reason._tag, "Declared");
  assert.equal(missing.reason.code, "RecordNotFound");

  const { cid, remove } = yield* checkBlob(fixture, did, accessJwt);

  const consumerDir = process.argv[2];

  if (consumerDir) {
    yield* fixtureCall((signal) => {
      const child = promisify(execFile)(
        process.execPath,
        ["discovery.mjs", origin, handle, did, inactiveDid, cid],
        { cwd: consumerDir, signal },
      );

      // Keep the disposable write grant out of the command line.
      child.child.stdin?.end(accessJwt);

      return child;
    });
    yield* Effect.log(
      "Packed SDK guide passed six public reads and the Statusphere write and reads",
    );
  }

  yield* remove;

  return yield* Effect.log(
    "Effect client → reference PDS passed discovery, CRUD, pagination, stale write, extension, stream, snapshot, batch and blob checks",
    {
      events: Arr.map(events, (message) => message._tag),
      sequence: commit.seq,
      commit: created.commit.cid,
      record: created.cid,
    },
  );
});

const layer = Layer.mergeAll(
  XrpcClient.Client.layer.pipe(Layer.provideMerge(FetchHttpClient.layer)),
  SignedRepo.Repository.layer,
  Socket.layerWebSocketConstructorGlobal,
);

const probe = program.pipe(
  Effect.timeout(mixed ? "60 seconds" : "15 seconds"),
  Effect.scoped,
);

await Effect.runPromise(probe.pipe(Effect.provide(layer)));
