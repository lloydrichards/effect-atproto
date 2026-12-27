// Synthetic subscribeRepos frames. The CARs contain real record blocks and
// unsigned placeholder roots. Use these for decoding, never for verification.
import { Buffer } from "node:buffer";
import process from "node:process";
import {
  Array as Arr,
  Console,
  Data,
  Effect,
  Option,
  Record,
  Runtime,
  Schema,
} from "effect";
import { Car, LexCbor } from "@effect-atproto/core";
import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";
import { WebSocketServer } from "ws";

const encode = Schema.encodeEffect(LexCbor.from(Schema.Unknown));
const link = Schema.decodeEffect(LexCbor.CidLinkFromString);
const createdAt = "2026-01-02T12:00:00.000Z";
const collection = "app.bsky.feed.post";
const path = collection + "/3ki5l7q2tr22b";

class AsyncDigestUnsupported extends Data.TaggedError(
  "AsyncDigestUnsupported",
) {}

const block = Effect.fnUntraced(
  /** @param {unknown} value */ function* (value) {
    const bytes = yield* encode(value);

    const multihash = sha256.digest(bytes);

    // multiformats also supports async hashers. Its Node SHA-256 implementation is synchronous.
    if ("then" in multihash) return yield* new AsyncDigestUnsupported({});

    const cid = yield* link(CID.createV1(0x71, multihash).toString());

    return { cid, bytes };
  },
);

const frame = Effect.fnUntraced(
  /** @param {string} t @param {unknown} payload */ function* (t, payload) {
    const header = yield* encode({ op: 1, t });
    const body = yield* encode(payload);

    return Buffer.concat([header, body]);
  },
);

const change = Effect.fnUntraced(
  /**
   * @param {number} seq
   * @param {string} author
   * @param {string} action
   * @param {string} [text]
   */
  function* (seq, author, action, text) {
    const repo = "did:web:" + author + ".example";
    const rev = "222222222222" + (seq + 2);

    const record =
      action === "delete"
        ? null
        : yield* block({ $type: collection, text, createdAt });

    const cid = record?.cid ?? null;
    const root = yield* block({ repo, rev, path, cid });

    // The broken example references a post block missing from the archive.
    const archive = record && mode !== "broken" ? [root, record] : [root];
    const blocks = yield* Car.write([root.cid], archive);

    return yield* frame("#commit", {
      seq,
      repo,
      rev,
      since: seq > 2 ? "222222222222" + (seq + 1) : null,
      time: createdAt,
      commit: root.cid,
      rebase: false,
      tooBig: false,
      ops: [{ action, path, cid }],
      blocks,
      blobs: [],
    });
  },
);

const mode = process.argv[2] ?? "one";
const first = change(1, "alice", "create", "Coffee at noon?");

const changes = [
  first,
  change(2, "bob", "create", "See you at noon"),
  change(3, "bob", "update", "See you at one"),
  change(4, "bob", "update", ""),
  change(5, "bob", "delete"),
];

const modes = {
  one: [first],
  changes,
  resume: changes,
  broken: [first],
  info: [frame("#info", { name: "OutdatedCursor" })],
  idle: [],
  close: [],
};

const replay = Effect.gen(function* () {
  const selected = Arr.findFirst(Record.keys(modes), (key) => key === mode);

  if (Option.isNone(selected)) {
    yield* Console.error(
      "Choose a replay mode:",
      Arr.join(Record.keys(modes), ", "),
    );

    return;
  }

  const frames = yield* Effect.forEach(modes[selected.value], (event) => event);

  const fault = process.argv[3];

  const conflict =
    mode === "resume" && fault === "conflict"
      ? yield* change(3, "bob", "update", "See you at two")
      : undefined;

  const server = new WebSocketServer({
    host: "127.0.0.1",
    port: 13013,
    path: "/xrpc/com.atproto.sync.subscribeRepos",
  });

  server.on("connection", (socket, request) => {
    if (mode === "close") {
      socket.close(1011, "Simulated disconnect");

      return;
    }

    if (mode === "resume") {
      const url = new URL(request.url ?? "/", "http://127.0.0.1:13013");
      const cursor = Number(url.searchParams.get("cursor"));

      if (
        !Number.isSafeInteger(cursor) ||
        cursor < 0 ||
        cursor > frames.length
      ) {
        socket.close(1008, "Invalid replay cursor");

        return;
      }

      // Include the saved event so the consumer can compare it before continuing.
      for (const [index, bytes] of frames.entries()) {
        const seq = index + 1;

        if (seq < cursor || (fault === "gap" && seq === 4)) continue;
        socket.send(conflict && cursor === 3 && seq === 3 ? conflict : bytes);
      }

      return;
    }

    // Stay connected until the consumer stops reading.
    for (const bytes of frames) socket.send(bytes);
  });

  /** @type {Effect.Effect<void, Error>} */
  const listening = Effect.callback((resume) => {
    server.once("listening", () => resume(Effect.void));
    server.once("error", (cause) => resume(Effect.fail(cause)));
  });

  yield* listening;
  yield* Console.log("Local replay", mode, "at http://127.0.0.1:13013");
});

// Keep the downloaded script independent of a platform package. The server
// keeps Node running after startup. Report a failed bind as a nonzero exit.
const runMain = Runtime.makeRunMain(({ fiber, teardown }) => {
  fiber.addObserver((exit) => {
    teardown(exit, (code) => {
      process.exitCode = code;
    });
  });
});

runMain(replay);
