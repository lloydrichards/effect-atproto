// https://atproto.com/specs/sync and the bundled com.atproto.sync Lexicons.
import { Effect, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { expect, it } from "vitest";
import { Sync, XrpcClient } from "../src/index.js";
import { parseLink } from "./support/properties.js";
import { frame, scriptedSocket } from "./support/socket.js";

const origin = "https://events.test";
const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const rev = "2222222222222";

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

  const cid = parseLink(
    "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
  );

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
