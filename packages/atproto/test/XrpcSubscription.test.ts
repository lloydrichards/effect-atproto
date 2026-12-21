import {
  Array as Arr,
  Cause,
  Context,
  Data,
  Deferred,
  Effect,
  Equal,
  Exit,
  Fiber,
  Layer,
  Predicate,
  Ref,
  Result,
  Schema,
  SchemaGetter,
  Stream,
  Tracer,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServerRequest } from "effect/http";
import { Socket } from "effect/socket";
import { expect, expectTypeOf, it } from "vitest";
import {
  LexCbor,
  Sync,
  Xrpc,
  XrpcClient,
  XrpcGroup,
  XrpcServer,
  type XrpcRequestError,
  type XrpcSubscriptionError,
} from "../src/index.js";

import { parseLink, check, text } from "./support/properties.js";

const origin = "https://events.test";
const path = "/xrpc/com.example.repos.events";
const cursor = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const feed = Xrpc.subscription("com.example.repos.events", {
  params: Schema.Struct({ cursor: Schema.optionalKey(cursor) }),
  message: {
    "#commit": Schema.Struct({ seq: Schema.Int, blocks: Schema.Uint8Array }),
    "#info": Schema.Struct({
      name: Schema.String,
      note: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  },
  errors: ["FutureCursor"],
});

type Message = Xrpc.SubscriptionMessage<typeof feed>;

type ExpectedMessage = Data.TaggedEnum<{
  "#commit": {
    readonly payload: { readonly seq: number; readonly blocks: Uint8Array };
  };
  "#info": {
    readonly payload: {
      readonly name: string;
      readonly note?: string | null | undefined;
    };
  };
}>;

const messages = Data.taggedEnum<ExpectedMessage>();

type FeedStream = Stream.Stream<
  Message,
  XrpcRequestError | XrpcSubscriptionError<"FutureCursor">,
  Socket.WebSocketConstructor
>;

type FeedHandler = (request: {
  readonly params: { readonly cursor?: number };
}) => Stream.Stream<Message, XrpcServer.DeclaredError<"FutureCursor">>;

const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

const wait = <A>(deferred: Deferred.Deferred<A>) =>
  Deferred.await(deferred).pipe(Effect.timeout("2 seconds"));

const blocks = new Uint8Array([1, 2]);

const commit = (seq: number) =>
  messages["#commit"]({
    payload: { seq, blocks },
  });

const encode = Schema.encodeResult(LexCbor.from(Schema.Unknown));

function frame(
  header: { op: number; t?: string },
  payload: Parameters<typeof encode>[0],
) {
  const first = Result.getOrThrow(encode(header));
  const second = Result.getOrThrow(encode(payload));
  const bytes = new Uint8Array(first.length + second.length);
  bytes.set(first);
  bytes.set(second, first.length);

  return bytes;
}

// Header and payload encoded by @atproto/lex-cbor 0.1.13.
const referenceCommit = Result.getOrThrow(
  Schema.decodeResult(Schema.Uint8ArrayFromHex)(
    "a261746723636f6d6d6974626f7001a2637365710866626c6f636b73420102",
  ),
);

const commitFrame = (seq: number) =>
  frame({ op: 1, t: "#commit" }, { seq, blocks });

class TestWebSocket extends EventTarget implements Socket.WebSocketLike {
  readyState = 0;
  readonly closed = Deferred.makeUnsafe<number>();
  readonly clientCloses: Array<number> = [];

  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  message(data: Uint8Array | string) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  peerClose(code: number, reason = "") {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }

  close(code = 1000) {
    this.clientCloses.push(code);

    if (this.readyState !== 3) this.peerClose(code);
    Deferred.doneUnsafe(this.closed, Effect.succeed(code));
  }

  send() {
    throw new Error("XRPC subscriptions should never send client messages.");
  }
}

function scriptedSocket(script: (socket: TestWebSocket, url: URL) => void) {
  const connections: Array<{ socket: TestWebSocket; url: URL }> = [];
  const opened = Deferred.makeUnsafe<TestWebSocket>();

  const construct = (url: string) => {
    const socket = new TestWebSocket();
    const target = new URL(url);
    connections.push({ socket, url: target });
    queueMicrotask(() => {
      Deferred.doneUnsafe(opened, Effect.succeed(socket));
      script(socket, target);
    });

    return socket;
  };

  return { construct, connections, opened };
}

function withClient<A, E, R>(
  program: Effect.Effect<A, E, R>,
  construct: Socket.WebSocketConstructor["Service"],
) {
  return program.pipe(
    Effect.provide(layer),
    Effect.provideService(Socket.WebSocketConstructor, construct),
  );
}

it("opens a fresh socket per run and closes it after take while the caller stays in scope", () => {
  const fixture = scriptedSocket((socket) => {
    socket.open();
    socket.message(frame({ op: 99 }, {}));
    socket.message(frame({ op: 1, t: "#future" }, { seq: 5 }));
    socket.message(referenceCommit);
    socket.message(frame({ op: -1 }, { error: "FutureCursor" }));
  });

  const program = Effect.gen(function* () {
    const xrpc = yield* XrpcClient;
    const stream = xrpc.subscribe(feed, { origin, params: { cursor: 0 } });
    expectTypeOf(stream).toEqualTypeOf<FeedStream>();
    expectTypeOf<Message>().toEqualTypeOf<ExpectedMessage>();
    expect(fixture.connections).toHaveLength(0);
    const first = Stream.runCollect(Stream.take(stream, 1));
    expect(yield* first).toEqual([commit(8)]);
    expect(fixture.connections[0]?.socket.clientCloses).toEqual([1000]);
    expect(yield* first).toEqual([commit(8)]);
    expect(fixture.connections[1]?.socket.clientCloses).toEqual([1000]);
    expect(Arr.map(fixture.connections, ({ url }) => url.href)).toEqual([
      "wss://events.test/xrpc/com.example.repos.events?cursor=0",
      "wss://events.test/xrpc/com.example.repos.events?cursor=0",
    ]);
  });

  return Effect.runPromise(
    Effect.scoped(withClient(program, fixture.construct)),
  );
});

it("decodes generated repo stream messages from CBOR frames", () => {
  const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
  const time = "2026-12-18T12:00:00Z";
  const rev = "2222222222222";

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

  return Effect.runPromise(withClient(program, fixture.construct));
});

it.each([true, false])(
  "traces the decoded frame under its causal parent with timing enabled=%s",
  (timing) => {
    const fixture = scriptedSocket((socket) => {
      socket.open();
      socket.message(frame({ op: 1, t: "#future" }, { seq: 5 }));
      socket.message(commitFrame(7));
    });

    const parent = Tracer.externalSpan({
      traceId: "11111111111111111111111111111111",
      spanId: "2222222222222222",
    });

    const spans: Array<Tracer.Span> = [];

    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);

        return span;
      },
    });

    const program = Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

      const stream = xrpc.subscribe(feed, {
        origin,
        params: {},
        traceFrame: (message) =>
          Predicate.isTagged(message, "#commit")
            ? Effect.succeed({
                name: "receive commit",
                parent,
                attributes: { seq: message.payload.seq },
              })
            : Effect.undefined,
      });

      expect(yield* Stream.runCollect(Stream.take(stream, 1))).toEqual([
        commit(7),
      ]);
      expect(spans).toHaveLength(1);

      expect(spans[0]).toMatchObject({
        name: "receive commit",
        kind: "consumer",
        traceId: parent.traceId,
        parent: { _tag: "Some", value: parent },
        status: { _tag: "Ended" },
      });
      expect(spans[0]?.attributes.get("seq")).toBe(7);

      const status = spans[0]?.status;
      expect(status?._tag).toBe("Ended");

      if (status?._tag === "Ended")
        expect(
          status.startTime > 0n && status.endTime >= status.startTime,
        ).toBe(timing);

      if (!timing) expect(status).toMatchObject({ startTime: 0n, endTime: 0n });
    });

    return Effect.runPromise(
      withClient(program, fixture.construct).pipe(
        Effect.withTracer(tracer),
        Effect.withTracerTiming(timing),
      ),
    );
  },
);

it.each(["handshake", "read"] as const)(
  "closes the socket when a fiber is interrupted during %s",
  (phase) => {
    const fixture = scriptedSocket((socket) => {
      if (phase === "read") {
        socket.open();
        socket.message(commitFrame(7));
      }
    });

    const program = Effect.gen(function* () {
      const xrpc = yield* XrpcClient;
      const readStarted = yield* Deferred.make<void>();
      const stream = xrpc.subscribe(feed, { origin, params: {} });

      const fiber = yield* Effect.forkChild(
        Stream.runForEach(stream, () =>
          Deferred.succeed(readStarted, undefined),
        ),
      );

      const socket = yield* wait(fixture.opened);

      if (phase === "read") yield* wait(readStarted);
      expect(socket.readyState).toBe(phase === "read" ? 1 : 0);
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(
        true,
      );
      expect(yield* wait(socket.closed)).toBe(1000);
      expect(fixture.connections).toHaveLength(1);
      expect(fixture.connections[0]?.url.search).toBe("");
    });

    return Effect.runPromise(withClient(program, fixture.construct));
  },
);

it.each(["inclusive", "exclusive"] as const)(
  "replays from the caller's saved cursor against an %s source",
  (policy) => {
    const fixture = scriptedSocket((socket, url) => {
      const after = Number(url.searchParams.get("cursor"));
      socket.open();

      if (after === 0) {
        socket.message(commitFrame(4));
        socket.peerClose(1000, "rotate");
      } else {
        if (policy === "inclusive") socket.message(commitFrame(after));
        socket.message(commitFrame(9));
        socket.peerClose(1000, "caught up");
      }
    });

    const program = Effect.gen(function* () {
      const saved = yield* Ref.make(0);
      const applied: Array<number> = [];
      const xrpc = yield* XrpcClient;

      const attempt = Effect.gen(function* () {
        const last = yield* Ref.get(saved);
        let firstSequence = true;

        const events = xrpc.subscribe(feed, {
          origin,
          params: { cursor: last },
        });

        yield* Stream.runForEach(
          events,
          Effect.fnUntraced(function* (event) {
            if (Predicate.isTagged(event, "#info")) return;
            const { seq } = event.payload;
            const boundary = firstSequence && seq === last;
            firstSequence = false;

            if (boundary) return;
            expect(seq).toBeGreaterThan(yield* Ref.get(saved));
            applied.push(seq);
            yield* Ref.set(saved, seq);
          }),
        );
      });

      const first = yield* Effect.flip(attempt);
      expect(first).toMatchObject({
        _tag: "XrpcSubscriptionError",
        reason: { _tag: "Closed", code: 1000, closeReason: "rotate" },
      });
      expect(yield* Ref.get(saved)).toBe(4);
      expect(fixture.connections).toHaveLength(1);
      yield* Effect.flip(attempt);
      expect(applied).toEqual([4, 9]);
      expect(yield* Ref.get(saved)).toBe(9);
      expect(Arr.map(fixture.connections, ({ url }) => url.search)).toEqual([
        "?cursor=0",
        "?cursor=4",
      ]);
    });

    return Effect.runPromise(withClient(program, fixture.construct));
  },
);

it("emits informational messages and preserves a terminal remote code", () => {
  const fixture = scriptedSocket((socket) => {
    socket.open();
    socket.message(frame({ op: 1, t: "#info" }, { name: "OutdatedCursor" }));
    socket.message(
      frame({ op: -1 }, { error: "FutureCursor", message: "ahead" }),
    );
  });

  const program = Effect.gen(function* () {
    const xrpc = yield* XrpcClient;
    const output: Array<Message> = [];

    const error = yield* Effect.flip(
      Stream.runForEach(
        xrpc.subscribe(feed, { origin, params: {} }),
        (message) =>
          Effect.sync(() => {
            output.push(message);
          }),
      ),
    );

    expect(output).toEqual([
      { _tag: "#info", payload: { name: "OutdatedCursor" } },
    ]);
    expect(error).toMatchObject({
      _tag: "XrpcSubscriptionError",
      reason: {
        _tag: "Remote",
        error: { _tag: "Declared", code: "FutureCursor", message: "ahead" },
      },
    });
    expect(fixture.connections[0]?.socket.clientCloses).toEqual([1000]);
  });

  return Effect.runPromise(withClient(program, fixture.construct));
});

it.each([
  ["text frame", "not binary", "Frame"],
  ["truncated CBOR", new Uint8Array([0xa1]), "Frame"],
  [
    "extra CBOR object",
    new Uint8Array([0xa1, 0x62, 0x6f, 0x70, 0x01, 0xa0, 0xa0]),
    "Frame",
  ],
  ["missing message tag", frame({ op: 1 }, {}), "Frame"],
  [
    "wrong payload for known tag",
    frame({ op: 1, t: "#commit" }, { seq: "invalid", blocks }),
    "Message",
  ],
] as const)(
  "fails on %s and closes the attempt",
  (_description, bytes, tag) => {
    const fixture = scriptedSocket((socket) => {
      socket.open();
      socket.message(bytes);
    });

    const program = Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

      const error = yield* Effect.flip(
        Stream.runDrain(xrpc.subscribe(feed, { origin, params: {} })),
      );

      expect(error).toMatchObject({
        _tag: "XrpcSubscriptionError",
        reason: { _tag: tag },
      });
      expect(fixture.connections[0]?.socket.clientCloses).toEqual([1000]);
    });

    return Effect.runPromise(withClient(program, fixture.construct));
  },
);

it("rejects an invalid cursor before opening the WebSocket", () => {
  const fixture = scriptedSocket((socket) => socket.open());

  const program = Effect.gen(function* () {
    const xrpc = yield* XrpcClient;

    const error = yield* Effect.flip(
      Stream.runDrain(xrpc.subscribe(feed, { origin, params: { cursor: -1 } })),
    );

    expect(error).toMatchObject({ _tag: "XrpcRequestError", reason: "params" });
    expect(fixture.connections).toHaveLength(0);
  });

  return Effect.runPromise(withClient(program, fixture.construct));
});

it("reports a constructor failure through the stream error channel", () => {
  const cause = new Error("socket constructor failed");

  const program = Effect.gen(function* () {
    const xrpc = yield* XrpcClient;

    const error = yield* Effect.flip(
      Stream.runDrain(xrpc.subscribe(feed, { origin, params: {} })),
    );

    expect(error).toMatchObject({
      _tag: "XrpcSubscriptionError",
      reason: { _tag: "Open", cause },
    });
  });

  return Effect.runPromise(
    withClient(program, () => {
      throw cause;
    }),
  );
});

const FeedRoutes = XrpcGroup.make("feed", feed);

function withRouter(handler: FeedHandler) {
  return HttpRouter.toHttpEffect(
    XrpcServer.layer(FeedRoutes).pipe(
      Layer.provide(
        XrpcServer.handlers(FeedRoutes, (builder) =>
          builder.handle(feed, handler),
        ),
      ),
    ),
  );
}

function serverSocket() {
  const messages: Array<Uint8Array> = [];
  const peerClosed = Deferred.makeUnsafe<never, Socket.SocketError>();
  const released = Deferred.makeUnsafe<void>();
  const sent = Deferred.makeUnsafe<void>();

  const write = (message: Uint8Array | string | Socket.CloseEvent) =>
    Effect.sync(() => {
      if (!(message instanceof Uint8Array))
        throw new Error("Expected binary output.");
      messages.push(message);
      Deferred.doneUnsafe(sent, Effect.void);
    });

  const socket = Socket.make({
    reader: Effect.acquireRelease(
      Effect.succeed({
        pull: Deferred.await(peerClosed),
        upgrade: Socket.SocketUpgradeError.unsupported,
      }),
      () => Deferred.succeed(released, undefined),
    ),
    writer: Effect.succeed({
      write,
      writeAll: (frames) => Effect.forEach(frames, write, { discard: true }),
    }),
  });

  return { socket, messages, peerClosed, released, sent };
}

function request(query: string, upgrade?: Socket.Socket) {
  const incoming = HttpServerRequest.fromWeb(
    new Request(origin + path + query, {
      headers: upgrade ? { upgrade: "websocket" } : {},
    }),
  );

  if (upgrade)
    Object.defineProperty(incoming, "upgrade", {
      value: Effect.succeed(upgrade),
    });

  return incoming;
}

function replay(frames: ReadonlyArray<Uint8Array>) {
  return scriptedSocket((peer) => {
    peer.open();

    for (const bytes of frames) peer.message(bytes);

    peer.peerClose(1000);
  }).construct;
}

it("round-trips signed 64-bit subscription integers beyond the safe number range", () => {
  const limit = 1n << 63n;

  const magnitude = Schema.BigInt.check(
    Schema.isBetweenBigInt({ minimum: 1n << 53n, maximum: limit - 1n }),
  );

  const events = Xrpc.subscription(feed.nsid, {
    message: {
      "#counts": Schema.Struct({ values: Schema.Array(Schema.BigInt) }),
    },
  });

  const group = XrpcGroup.make("counts", events);
  const counts = Data.taggedEnum<Xrpc.SubscriptionMessage<typeof events>>();

  const roundTrip = Effect.fnUntraced(
    function* (n: bigint) {
      const event = counts["#counts"]({
        payload: { values: [-limit, -n, n, limit - 1n] },
      });

      const handlers = XrpcServer.handlers(group, (builder) =>
        builder.handle(events, () => Stream.make(event)),
      );

      const app = yield* HttpRouter.toHttpEffect(
        XrpcServer.layer(group).pipe(Layer.provide(handlers)),
      );

      const socket = serverSocket();
      yield* Effect.provideService(
        app,
        HttpServerRequest.HttpServerRequest,
        request("", socket.socket),
      );

      const client = yield* XrpcClient;
      const incoming = client.subscribe(events, { origin });

      const received = yield* Stream.runCollect(Stream.take(incoming, 1)).pipe(
        Effect.provideService(
          Socket.WebSocketConstructor,
          replay(socket.messages),
        ),
      );

      return Equal.equals(received, [event]);
    },
    Effect.scoped,
    Effect.provide(layer),
  );

  return check(magnitude, roundTrip, 30);
});

class Sender extends Context.Service<Sender, string>()("test/Sender") {}

class Receiver extends Context.Service<Receiver, string>()("test/Receiver") {}

it("uses the handler's encoder and the subscriber's decoder for the same message", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const released = yield* Deferred.make<void>();

      const name = Schema.String.pipe(
        Schema.decode({
          encode: SchemaGetter.transformEffect((value) =>
            Effect.map(Sender, (prefix) => prefix + value),
          ),
          decode: SchemaGetter.transformEffect((value) =>
            Effect.acquireRelease(
              Effect.map(Receiver, (prefix) => prefix + value),
              () => Deferred.succeed(released, undefined),
            ),
          ),
        }),
      );

      const events = Xrpc.subscription(feed.nsid, {
        message: { "#info": Schema.Struct({ name }) },
      });

      const group = XrpcGroup.make("events", events);

      const handlers = XrpcServer.handlers(group, (builder) =>
        builder.handle(events, () =>
          Stream.make(messages["#info"]({ payload: { name: "hello" } })),
        ),
      );

      expectTypeOf<Layer.Services<typeof handlers>>().toEqualTypeOf<Sender>();
      const socket = serverSocket();

      const app = yield* HttpRouter.toHttpEffect(
        XrpcServer.layer(group).pipe(
          Layer.provide(handlers),
          Layer.provide(Layer.succeed(Sender, "sent:")),
        ),
      );

      yield* Effect.provideService(
        app,
        HttpServerRequest.HttpServerRequest,
        request("", socket.socket),
      );

      const client = yield* XrpcClient;

      const other = Xrpc.subscription("com.example.repos.state", {
        message: { "#ready": Schema.Struct({}) },
      });

      const ambiguous = (flag: boolean) =>
        // @ts-expect-error A single descriptor must know which message schemas it accepts.
        Xrpc.subscription(feed.nsid, {
          message: flag ? events.message : other.message,
        });

      expectTypeOf(ambiguous).toBeFunction();

      const subscribe = (endpoint: typeof events | typeof other) =>
        client.subscribe(endpoint, { origin });

      const incoming = subscribe(events);

      expectTypeOf<Stream.Success<typeof incoming>["_tag"]>().toEqualTypeOf<
        "#info" | "#ready"
      >();
      expectTypeOf<Stream.Services<typeof incoming>>().toEqualTypeOf<
        Receiver | Socket.WebSocketConstructor
      >();

      const received = yield* Stream.runCollect(Stream.take(incoming, 1)).pipe(
        Effect.provideService(
          Socket.WebSocketConstructor,
          replay(socket.messages),
        ),
        Effect.provideService(Receiver, "received:"),
      );

      expect(yield* Deferred.isDone(released)).toBe(true);
      expect(received).toEqual([
        { _tag: "#info", payload: { name: "received:sent:hello" } },
      ]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  ));

it("omits undefined optional fields and preserves explicit null across a subscription", () =>
  check(
    text,
    (name) =>
      Effect.scoped(
        Effect.gen(function* () {
          const fixture = serverSocket();

          const app = yield* withRouter(() =>
            Stream.make(
              messages["#info"]({ payload: { name } }),
              messages["#info"]({ payload: { name, note: undefined } }),
              messages["#info"]({ payload: { name, note: null } }),
            ),
          );

          yield* Effect.provideService(
            app,
            HttpServerRequest.HttpServerRequest,
            request("", fixture.socket),
          );

          const header = { op: 1, t: "#info" };

          return Equal.equals(fixture.messages, [
            frame(header, { name }),
            frame(header, { name }),
            frame(header, { name, note: null }),
          ]);
        }),
      ),
    30,
  ));

it("mounts typed subscription handlers and frames their declared failures after upgrade", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = serverSocket();

        const app = yield* withRouter(({ params }) => {
          expectTypeOf(params.cursor).toEqualTypeOf<number | undefined>();
          expect(params.cursor).toBe(7);

          return Stream.make(commit(8)).pipe(
            Stream.concat(
              Stream.fail(
                XrpcServer.error("FutureCursor", { message: "test" }),
              ),
            ),
          );
        });

        yield* Effect.scoped(
          Effect.provideService(
            app,
            HttpServerRequest.HttpServerRequest,
            request("?cursor=7", fixture.socket),
          ),
        );
        // Concatenated header and payload maps from @atproto/lex-cbor 0.1.13.
        const fromHex = Schema.decodeEffect(Schema.Uint8ArrayFromHex);
        expect(fixture.messages).toEqual([
          referenceCommit,
          yield* fromHex(
            "a1626f7020a2656572726f726c467574757265437572736f72676d6573736167656474657374",
          ),
        ]);
        yield* wait(fixture.released);
      }),
    ),
  ));

it("rejects requests with the wrong method, no upgrade, or a malformed cursor before starting the handler", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = serverSocket();

        const app = yield* withRouter(() => {
          throw new Error("handler must not run");
        });

        const plain = yield* Effect.provideService(
          app,
          HttpServerRequest.HttpServerRequest,
          request(""),
        );

        expect(plain.status).toBe(426);
        expect(plain.headers["upgrade"]).toBe("websocket");

        const post = HttpServerRequest.fromWeb(
          new Request(origin + path, { method: "POST" }),
        );

        const wrongMethod = yield* Effect.provideService(
          app,
          HttpServerRequest.HttpServerRequest,
          post,
        );

        expect(wrongMethod.status).toBe(405);
        expect(wrongMethod.headers["allow"]).toBe("GET");

        const duplicate = yield* Effect.provideService(
          app,
          HttpServerRequest.HttpServerRequest,
          request("?cursor=1&cursor=2", fixture.socket),
        );

        expect(duplicate.status).toBe(400);
        expect(fixture.messages).toEqual([]);
      }),
    ),
  ));

it("interrupts a server stream when the peer disconnects while the handler awaits data", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = serverSocket();
        const handlerReleased = yield* Deferred.make<void>();

        const app = yield* withRouter(() =>
          Stream.make(commit(7)).pipe(
            Stream.concat(Stream.never),
            Stream.ensuring(Deferred.succeed(handlerReleased, undefined)),
          ),
        );

        const running = yield* Effect.forkChild(
          Effect.provideService(
            app,
            HttpServerRequest.HttpServerRequest,
            request("", fixture.socket),
          ),
        );

        yield* wait(fixture.sent);
        yield* Deferred.fail(
          fixture.peerClosed,
          new Socket.SocketError({
            reason: new Socket.SocketCloseError({ code: 1000 }),
          }),
        );
        yield* Fiber.join(running);
        yield* wait(handlerReleased);
        yield* wait(fixture.released);
      }),
    ),
  ));
