// https://atproto.com/specs/sync and the bundled com.atproto.sync Lexicons.
import { Effect, Layer, Schema, type Scope, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { assert, expect, expectTypeOf, it } from "vitest";
import { Sync, XrpcClient } from "../src/index.js";
import { scriptedHttp } from "./support/http.js";
import { parseLink } from "./support/properties.js";
import { frame, scriptedSocket } from "./support/socket.js";

const origin = "https://events.test";
const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const rev = "2222222222222";
const head = "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4";

// ../lexicons/com.atproto.sync.getBlob.json
const blobCid = "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe";

it("requests a public blob by DID and raw CID and streams the reported media type", () => {
  const bytes = Uint8Array.of(1, 2, 3);
  const contentType = "application/vnd.example.data; version=1";

  const http = scriptedHttp(
    new Response(bytes, { headers: { "content-type": contentType } }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;

      const call = client.query(Sync.getBlob, {
        origin,
        params: { did, cid: blobCid },
      });

      expectTypeOf<Effect.Services<typeof call>>().toEqualTypeOf<Scope.Scope>();
      const download = yield* call;
      const [request] = http.requests;

      if (!request) assert.fail("Expected a blob request");

      const url = new URL(request.url);
      expect(url.pathname).toBe("/xrpc/com.atproto.sync.getBlob");
      expect(url.searchParams.get("did")).toBe(did);
      expect(url.searchParams.get("cid")).toBe(blobCid);
      expect(request.method).toBe("GET");
      expect(request.headers.get("accept")).toBe("*/*");
      expect(download.contentType).toBe(contentType);
      expect(download.contentLength).toBeUndefined();
      expect(yield* Stream.runCollect(download.body)).toEqual([bytes]);
    }).pipe(Effect.scoped, Effect.provide(http.client)),
  );
});

it("rejects malformed blob CIDs before dispatch and reports BlobNotFound for a missing blob", () => {
  const http = scriptedHttp(
    Response.json({ error: "BlobNotFound" }, { status: 400 }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;

      const read = (cid: string) =>
        client.query(Sync.getBlob, { origin, params: { did, cid } });

      const invalid = yield* Effect.flip(read("invalid"));
      expect(invalid._tag).toBe("XrpcRequestError");
      expect(http.requests).toHaveLength(0);
      expect(yield* Effect.flip(read(blobCid))).toMatchObject({
        _tag: "XrpcRemoteError",
        reason: { _tag: "Declared", code: "BlobNotFound" },
      });
    }).pipe(Effect.scoped, Effect.provide(http.client)),
  );
});

// ../lexicons/com.atproto.sync.getLatestCommit.json
it("reads the current commit CID and revision by DID", () => {
  const http = scriptedHttp(Response.json({ cid: head, rev }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;

      const latest = client.query(Sync.getLatestCommit, {
        origin,
        params: { did },
      });

      expect(yield* latest).toEqual({ cid: head, rev });
      expect(http.requests).toMatchObject([
        {
          url: `${origin}/xrpc/com.atproto.sync.getLatestCommit?did=${encodeURIComponent(did)}`,
          method: "GET",
        },
      ]);
    }).pipe(Effect.provide(http.client)),
  );
});

it.each([
  { cid: "invalid", rev },
  { cid: head, rev: "invalid" },
])("rejects malformed commit metadata %o", (body) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;

      const error = yield* Effect.flip(
        client.query(Sync.getLatestCommit, { origin, params: { did } }),
      );

      expect(error._tag).toBe("XrpcResponseError");
    }).pipe(Effect.provide(scriptedHttp(Response.json(body)).client)),
  ),
);

// ../lexicons/com.atproto.sync.getRepoStatus.json
it("accepts absent and new inactivity reasons and reports missing repositories separately", () => {
  const inactive = { did, active: false };
  const future = { ...inactive, status: "new-status" };

  const http = scriptedHttp(
    Response.json(inactive),
    Response.json(future),
    Response.json({ error: "RepoNotFound" }, { status: 400 }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;

      const status = client.query(Sync.getRepoStatus, {
        origin,
        params: { did },
      });

      expect(yield* status).toEqual(inactive);
      expect(yield* status).toEqual(future);
      expect(yield* Effect.flip(status)).toMatchObject({
        _tag: "XrpcRemoteError",
        reason: { _tag: "Declared", code: "RepoNotFound" },
      });
    }).pipe(Effect.provide(http.client)),
  );
});

// ../lexicons/com.atproto.sync.listRepos.json
it("keeps the page cursor intact and defaults to 500 repositories", () => {
  const cursor = "next/+%2F&=";
  const repo = { did, head, rev };

  const http = scriptedHttp(
    Response.json({ repos: [repo], cursor }),
    Response.json({ repos: [] }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;
      const first = yield* client.query(Sync.listRepos, { origin, params: {} });

      expect(first).toEqual({ repos: [repo], cursor });
      expect(http.requests).toMatchObject([
        {
          url: `${origin}/xrpc/com.atproto.sync.listRepos?limit=500`,
          method: "GET",
        },
      ]);

      if (first.cursor === undefined) assert.fail("Expected a cursor");

      const last = yield* client.query(Sync.listRepos, {
        origin,
        params: { cursor: first.cursor, limit: 1000 },
      });

      const second = http.requests[1];

      if (!second) assert.fail("Expected a second page request");

      const url = new URL(second.url);
      expect(url.searchParams.get("cursor")).toBe(cursor);
      expect(url.searchParams.get("limit")).toBe("1000");
      expect(last).toEqual({ repos: [] });
    }).pipe(Effect.provide(http.client)),
  );
});

it("rejects repository page sizes outside 1 to 1000 before dispatch", () => {
  const http = scriptedHttp();

  return Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* XrpcClient.Client;

      yield* Effect.forEach(
        [0, 1.5, 1001],
        (limit) =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(
              client.query(Sync.listRepos, { origin, params: { limit } }),
            );

            expect(error._tag).toBe("XrpcRequestError");
          }),
        { discard: true },
      );

      expect(http.requests).toHaveLength(0);
    }).pipe(Effect.provide(http.client)),
  );
});

it("requests a repository CAR with an optional starting revision", () => {
  const download = Sync.getRepo;
  const decode = Schema.decodeUnknownResult(download.params);
  expect(download.nsid).toBe("com.atproto.sync.getRepo");
  expect(download.output.mediaType).toBe("application/vnd.ipld.car");
  expect(decode({ did })._tag).toBe("Success");
  expect(decode({ did, since: rev })).toMatchObject({
    success: { did, since: rev },
  });
  expect(decode({ did, since: "invalid" })._tag).toBe("Failure");
});

it("decodes generated repo stream messages from CBOR frames", () => {
  const blocks = new Uint8Array([1, 2]);
  const time = "2026-12-18T12:00:00Z";

  const cid = parseLink(head);

  const repoCommit = {
    seq: 3,
    repo: did,
    rev,
    since: null,
    time,
    commit: cid,
    blocks,
    rebase: false,
    tooBig: false,
    blobs: [],
    ops: [
      { action: "delete", path: "com.example.notes/one", cid: null, prev: cid },
    ],
  };

  const sync = { seq: 2, did, rev, blocks, time };
  const identity = { seq: 1, did, time, handle: "handle.invalid" };
  const account = { seq: 4, did, time, active: false, status: "new-status" };
  const info = { name: "OutdatedCursor" };

  const fixture = scriptedSocket((socket) => {
    socket.open();
    socket.message(frame({ op: 1, t: "#info" }, info));
    socket.message(frame({ op: 1, t: "#identity" }, identity));
    socket.message(frame({ op: 1, t: "#future" }, { did, time }));
    socket.message(frame({ op: 1, t: "#sync" }, sync));
    socket.message(frame({ op: 1, t: "#commit" }, repoCommit));
    socket.message(frame({ op: 1, t: "#account" }, account));
  });

  const program = Effect.gen(function* () {
    const xrpc = yield* XrpcClient.Client;

    const events = xrpc.subscribe(Sync.subscribeRepos, {
      origin,
      params: { cursor: 0 },
    });

    expect(yield* Stream.runCollect(Stream.take(events, 5))).toEqual([
      { _tag: "#info", payload: info },
      { _tag: "#identity", payload: identity },
      { _tag: "#sync", payload: sync },
      { _tag: "#commit", payload: repoCommit },
      { _tag: "#account", payload: account },
    ]);
  });

  return Effect.runPromise(
    program.pipe(
      Effect.provideService(Socket.WebSocketConstructor, fixture.construct),
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
    ),
  );
});
