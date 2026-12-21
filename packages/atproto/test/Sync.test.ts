// https://atproto.com/specs/sync and the bundled com.atproto.sync Lexicons.
import { Effect, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { expect, it, vi } from "vitest";
import { Sync, XrpcClient } from "../src/index.js";
import { parseLink } from "./support/properties.js";
import { frame, scriptedSocket } from "./support/socket.js";

const origin = "https://events.test";
const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const rev = "2222222222222";
const head = "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4";

const run = <A, E>(
  program: Effect.Effect<A, E, XrpcClient>,
  request: typeof fetch,
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Effect.provideService(FetchHttpClient.Fetch, request),
    ),
  );

// ../lexicons/com.atproto.sync.getLatestCommit.json
it("reads the current commit CID and revision by DID", () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ cid: head, rev }));

  return run(
    Effect.gen(function* () {
      const client = yield* XrpcClient;

      const latest = client.query(Sync.getLatestCommit, {
        origin,
        params: { did },
      });

      expect(yield* latest).toEqual({ cid: head, rev });
      expect(request).toHaveBeenCalledExactlyOnceWith(
        new URL(
          `${origin}/xrpc/com.atproto.sync.getLatestCommit?did=${encodeURIComponent(did)}`,
        ),
        expect.objectContaining({ method: "GET" }),
      );
    }),
    request,
  );
});

it.each([
  { cid: "invalid", rev },
  { cid: head, rev: "invalid" },
])("rejects malformed commit metadata %o", (body) =>
  run(
    Effect.gen(function* () {
      const client = yield* XrpcClient;

      const error = yield* Effect.flip(
        client.query(Sync.getLatestCommit, { origin, params: { did } }),
      );

      expect(error._tag).toBe("XrpcResponseError");
    }),
    vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(body)),
  ),
);

// ../lexicons/com.atproto.sync.getRepoStatus.json
it("accepts absent and new inactivity reasons and reports missing repositories separately", () => {
  const inactive = { did, active: false };
  const future = { ...inactive, status: "new-status" };

  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(inactive))
    .mockResolvedValueOnce(Response.json(future))
    .mockResolvedValueOnce(
      Response.json({ error: "RepoNotFound" }, { status: 400 }),
    );

  return run(
    Effect.gen(function* () {
      const client = yield* XrpcClient;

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
    }),
    request,
  );
});

// ../lexicons/com.atproto.sync.listRepos.json
it("keeps the page cursor intact and defaults to 500 repositories", () => {
  const cursor = "next/+%2F&=";
  const repo = { did, head, rev };

  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ repos: [repo], cursor }))
    .mockResolvedValueOnce(Response.json({ repos: [] }));

  return run(
    Effect.gen(function* () {
      const client = yield* XrpcClient;
      const first = yield* client.query(Sync.listRepos, { origin, params: {} });

      expect(first).toEqual({ repos: [repo], cursor });
      expect(request).toHaveBeenCalledExactlyOnceWith(
        new URL(`${origin}/xrpc/com.atproto.sync.listRepos?limit=500`),
        expect.objectContaining({ method: "GET" }),
      );

      if (first.cursor === undefined)
        return yield* Effect.die("Expected a cursor");

      const last = yield* client.query(Sync.listRepos, {
        origin,
        params: { cursor: first.cursor, limit: 1000 },
      });

      const url = request.mock.calls[1]?.[0];

      if (!(url instanceof URL))
        return yield* Effect.die("Expected a request URL");
      expect(url.searchParams.get("cursor")).toBe(cursor);
      expect(url.searchParams.get("limit")).toBe("1000");
      expect(last).toEqual({ repos: [] });
    }),
    request,
  );
});

it("rejects repository page sizes outside 1 to 1000 before dispatch", () => {
  const request = vi.fn<typeof fetch>();

  return run(
    Effect.gen(function* () {
      const client = yield* XrpcClient;

      for (const limit of [0, 1.5, 1001]) {
        const error = yield* Effect.flip(
          client.query(Sync.listRepos, { origin, params: { limit } }),
        );

        expect(error._tag).toBe("XrpcRequestError");
      }

      expect(request).not.toHaveBeenCalled();
    }),
    request,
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
    const xrpc = yield* XrpcClient;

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
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Effect.provideService(Socket.WebSocketConstructor, fixture.construct),
    ),
  );
});
