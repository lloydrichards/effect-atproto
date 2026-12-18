import assert from "node:assert/strict";
import {
  Array as Arr,
  DateTime,
  Effect,
  Layer,
  Option,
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
import type * as Atproto from "../../packages/atproto/src/index.js";
import { startReferencePds } from "./reference-pds.ts";

// Read types from source so lint can run before the package build.
const entry = new URL("../../packages/atproto/dist/index.js", import.meta.url);
const {
  Car,
  Identity,
  LexCbor,
  SignedRepo,
  Sync,
  Syntax,
  Tid,
  XrpcClient,
}: typeof Atproto = await import(entry.href);

const collection = "app.bsky.feed.post";
const rkey = "3lt72uct3d22a";

const Session = Schema.Struct({ accessJwt: Schema.String });
const Created = Schema.Struct({
  cid: Syntax.Cid,
  commit: Schema.Struct({ cid: Syntax.Cid, rev: Tid.Tid }),
});
const Post = Schema.Struct({
  $type: Schema.Literal(collection),
  text: Schema.String,
  createdAt: Syntax.Datetime,
});

const seed = Effect.fn("ReferencePds.seed")(function* ({
  account,
  origin,
  password,
}: Awaited<ReturnType<typeof startReferencePds>>) {
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const signIn = yield* HttpClientRequest.post(
    `${origin}/xrpc/com.atproto.server.createSession`,
  ).pipe(HttpClientRequest.bodyJson({ identifier: account.handle, password }));
  const { accessJwt } = yield* http
    .execute(signIn)
    .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Session)));

  const record = {
    $type: collection,
    text: "One post from the reference PDS",
    createdAt: DateTime.formatIso(yield* DateTime.now),
  } as const;
  const create = yield* HttpClientRequest.post(
    `${origin}/xrpc/com.atproto.repo.createRecord`,
  ).pipe(
    HttpClientRequest.bearerToken(accessJwt),
    HttpClientRequest.bodyJson({ repo: account.did, collection, rkey, record }),
  );
  const created = yield* http
    .execute(create)
    .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Created)));

  return { created, record };
});

const program = Effect.gen(function* () {
  const fixture = yield* Effect.acquireRelease(
    Effect.promise(startReferencePds),
    ({ close }) => Effect.promise(close),
  );
  const { origin } = fixture;
  const did = yield* Schema.decodeUnknownEffect(Identity.Did)(
    fixture.account.did,
  );
  const { created, record } = yield* seed(fixture);
  const xrpc = yield* XrpcClient;
  const events = yield* xrpc
    .subscribe(Sync.subscribeRepos, { origin, params: { cursor: 0 } })
    .pipe(
      Stream.takeUntil(
        (event) =>
          event._tag === "#commit" &&
          event.payload.commit.toString() === created.commit.cid,
      ),
      Stream.runCollect,
    );

  assert.ok(
    Arr.some(
      events,
      (event) => event._tag === "#identity" && event.payload.did === did,
    ),
  );
  assert.ok(
    Arr.some(
      events,
      (event) =>
        event._tag === "#account" &&
        event.payload.did === did &&
        event.payload.active,
    ),
  );
  assert.ok(
    Arr.some(
      events,
      (event) => event._tag === "#sync" && event.payload.did === did,
    ),
  );

  const event = Option.getOrUndefined(Arr.last(events));

  assert.ok(event?._tag === "#commit", "Expected the test record's commit");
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
  const snapshot = yield* repo.open(
    did,
    Buffer.concat(chunks),
    created.commit.cid,
  );
  const stored = yield* snapshot.getRecord(collection, rkey);

  assert.equal(snapshot.head?.rev, commit.rev);
  assert.equal(stored?.cid.toString(), created.cid);
  assert.ok(stored);
  assert.deepEqual(
    yield* Schema.decodeEffect(LexCbor.from(Post))(stored.bytes),
    record,
  );

  yield* Effect.log("Reference PDS stream and snapshot agree", {
    events: Arr.map(events, (message) => message._tag),
    sequence: commit.seq,
    commit: created.commit.cid,
    record: created.cid,
  });
});

const layer = Layer.mergeAll(
  XrpcClient.layer.pipe(Layer.provideMerge(FetchHttpClient.layer)),
  SignedRepo.Repository.layer,
  Socket.layerWebSocketConstructorGlobal,
);

await Effect.runPromise(
  program.pipe(
    Effect.timeout("15 seconds"),
    Effect.scoped,
    Effect.provide(layer),
  ),
);
