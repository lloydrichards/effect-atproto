// https://atproto.com/specs/event-stream — framing, error messages and closure.
import {
  Array as Arr,
  Cause,
  Context,
  Data,
  Deferred,
  Latch,
  Effect,
  Option,
  Equal,
  Exit,
  Fiber,
  Layer,
  Logger,
  References,
  Predicate,
  Schema,
  SchemaGetter,
  Stream,
  Tracer,
} from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";
import { Socket } from "effect/socket";
import { assert, expect, expectTypeOf, it } from "vitest";
import { Xrpc, XrpcClient, XrpcServer } from "../src/index.js";

import { frame, scriptedSocket } from "./support/socket.js";
import { check, fixtureValue, text } from "./support/properties.js";

const origin = "https://events.test";
const path = "/xrpc/com.example.repos.events";
const cursor = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const note = Schema.optional(Schema.NullOr(Schema.String));

const feed = Xrpc.subscription("com.example.repos.events", {
  params: Schema.Struct({ cursor: Schema.optionalKey(cursor) }),
  message: {
    "#commit": Schema.Struct({ seq: Schema.Int, blocks: Schema.Uint8Array }),
    "#info": Schema.Struct({
      name: Schema.String,
      note,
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
      readonly note?: typeof note.Type;
    };
  };
}>;

const messages = Data.taggedEnum<ExpectedMessage>();

type FeedStream = Stream.Stream<
  Message,
  XrpcClient.RequestError | XrpcClient.SubscriptionError<"FutureCursor">,
  Socket.WebSocketConstructor
>;

type FeedHandler = (request: {
  readonly params: { readonly cursor?: number };
}) => Stream.Stream<Message, XrpcServer.DeclaredError<"FutureCursor">>;

const wait = <A>(deferred: Deferred.Deferred<A>) =>
  Deferred.await(deferred).pipe(Effect.timeout("2 seconds"));

const blocks = new Uint8Array([1, 2]);

const commit = (seq: number) =>
  messages["#commit"]({
    payload: { seq, blocks },
  });

// Header and payload encoded by @atproto/lex-cbor 0.1.13.
const referenceCommit = fixtureValue(
  Schema.decodeResult(Schema.Uint8ArrayFromHex)(
    "a261746723636f6d6d6974626f7001a2637365710866626c6f636b73420102",
  ),
);

const commitFrame = (seq: number) =>
  frame({ op: 1, t: "#commit" }, { seq, blocks });

function withSocket<A, E, R>(
  program: Effect.Effect<A, E, R>,
  construct: Socket.WebSocketConstructor["Service"],
) {
  return program.pipe(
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
    const stream = XrpcClient.subscribe(feed, {
      origin,
      params: { cursor: 0 },
    });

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
    Effect.scoped(withSocket(program, fixture.construct)),
  );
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
      const stream = XrpcClient.subscribe(feed, {
        origin,
        params: {},
        traceFrame: (message) =>
          Predicate.isTagged(message, "#commit")
            ? Effect.succeedSome({
                name: "receive commit",
                parent,
                attributes: { seq: message.payload.seq },
              })
            : Effect.succeedNone,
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

      if (status?._tag !== "Ended") assert.fail("Expected an ended span");
      expect(
        timing
          ? status.startTime > 0n && status.endTime >= status.startTime
          : status.startTime === 0n && status.endTime === 0n,
      ).toBe(true);
    });

    return Effect.runPromise(
      withSocket(program, fixture.construct).pipe(
        Effect.withTracer(tracer),
        Effect.withTracerTiming(timing),
      ),
    );
  },
);

it.each(["handshake", "read", "paused processing"] as const)(
  "closes the socket when a fiber is interrupted during %s",
  (phase) => {
    const fixture = scriptedSocket((socket) => {
      if (phase !== "handshake") {
        socket.open();
        socket.message(commitFrame(7));
      }
    });

    const program = Effect.gen(function* () {
      const readStarted = yield* Latch.make();
      const stream = XrpcClient.subscribe(feed, { origin, params: {} });

      const fiber = yield* Effect.forkChild(
        Stream.runForEach(stream, () =>
          readStarted.open.pipe(
            Effect.andThen(
              phase === "paused processing" ? Effect.never : Effect.void,
            ),
          ),
        ),
      );

      const socket = yield* wait(fixture.opened);

      if (phase !== "handshake")
        yield* readStarted.await.pipe(Effect.timeout("2 seconds"));

      if (phase === "paused processing") socket.message(commitFrame(8));
      expect(socket.readyState).toBe(phase === "handshake" ? 0 : 1);
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(
        true,
      );
      expect(yield* wait(socket.closed)).toBe(1000);
      expect(fixture.connections).toHaveLength(1);
      expect(fixture.connections[0]?.url.search).toBe("");
    });

    return Effect.runPromise(withSocket(program, fixture.construct));
  },
);

it.each(["drain", "interrupt"] as const)(
  "resumes a paused transport before closing on %s",
  (end) => {
    const fixture = scriptedSocket((socket) => {
      socket.open();
      socket.message(commitFrame(1));
    });

    const calls: Array<string> = [];

    const construct = (url: string) => {
      const socket = fixture.construct(url);
      socket.addEventListener("close", () => calls.push("close"));

      return Object.assign(socket, {
        pause: () => calls.push("pause"),
        resume: () => calls.push("resume"),
      });
    };

    const program = Effect.gen(function* () {
      const started = yield* Latch.make();
      const release = yield* Latch.make();
      const received: Array<number> = [];
      const deliveryCalls: Array<Array<string>> = [];

      const consumer = yield* XrpcClient.subscribe(feed, {
        origin,
        params: {},
      }).pipe(
        Stream.take(5),
        Stream.runForEach((message) =>
          Effect.gen(function* () {
            if (!Predicate.isTagged(message, "#commit")) return;

            received.push(message.payload.seq);

            if (message.payload.seq === 1) {
              yield* started.open;
              yield* release.await;
            } else deliveryCalls.push([...calls]);
          }),
        ),
        Effect.forkChild,
      );

      const socket = yield* wait(fixture.opened);
      yield* started.await.pipe(Effect.timeout("2 seconds"));
      // The watermark counts encoded bytes, including the CBOR framing.
      const size = 4 * 1024 * 1024;
      const payload = new Uint8Array(size);
      const header = { op: 1, t: "#commit" };

      const overhead =
        frame(header, { seq: 2, blocks: payload }).byteLength - size;

      for (const seq of [2, 3, 4, 5]) {
        const bytes = frame(header, {
          seq,
          blocks: payload.subarray(overhead),
        });

        expect(bytes.byteLength).toBe(size);
        expect(calls).toEqual([]);
        socket.message(bytes);
      }

      expect(calls).toEqual(["pause"]);
      expect(socket.readyState).toBe(1);

      if (end === "drain") {
        yield* release.open;
        yield* Fiber.join(consumer).pipe(Effect.timeout("2 seconds"));
      } else {
        yield* Fiber.interrupt(consumer);
      }

      const exit = yield* Fiber.await(consumer);
      expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(
        end === "interrupt",
      );
      expect(received).toEqual(end === "drain" ? [1, 2, 3, 4, 5] : [1]);
      expect(deliveryCalls).toEqual(
        Arr.map(received.slice(1), () => ["pause", "resume"]),
      );

      expect(calls).toEqual(["pause", "resume", "close"]);
      expect(socket.clientCloses).toEqual([1000]);
    });

    return Effect.runPromise(withSocket(program, construct));
  },
);

it("bounds unread bytes while a consumer is paused and reports overflow after draining buffered frames", () => {
  const fixture = scriptedSocket((socket) => {
    socket.open();
    socket.message(commitFrame(1));
  });

  const program = Effect.gen(function* () {
    const paused = yield* Latch.make();
    const resume = yield* Latch.make();
    const received: Array<number> = [];

    const consumer = yield* XrpcClient.subscribe(feed, {
      origin,
      params: {},
    }).pipe(
      Stream.runForEach((message) =>
        Effect.gen(function* () {
          if (!Predicate.isTagged(message, "#commit")) return;

          received.push(message.payload.seq);

          if (message.payload.seq === 1) {
            yield* paused.open;
            yield* resume.await;
          }
        }),
      ),
      Effect.flip,
      Effect.forkChild,
    );

    const socket = yield* wait(fixture.opened);
    yield* paused.await.pipe(Effect.timeout("2 seconds"));

    // Four 4 MiB payloads plus CBOR framing cross the 16 MiB socket limit.
    const payload = new Uint8Array(4 * 1024 * 1024);

    const send = (seq: number) =>
      socket.message(frame({ op: 1, t: "#commit" }, { seq, blocks: payload }));

    send(2);
    send(3);
    send(4);
    expect(socket.readyState).toBe(1);
    send(5);
    expect(yield* wait(socket.closed)).toBe(1008);
    socket.message(commitFrame(6));
    expect(received).toEqual([1]);

    yield* resume.open;
    const error = yield* Fiber.join(consumer).pipe(Effect.timeout("2 seconds"));
    expect(error).toMatchObject({
      _tag: "XrpcSubscriptionError",
      reason: { _tag: "Read" },
    });
    expect(received).toEqual([1, 2, 3, 4, 5]);
  });

  return Effect.runPromise(withSocket(program, fixture.construct));
});

// https://atproto.com/specs/event-stream — a source can replay the saved sequence.
// Only the consumer can decide whether the boundary event is already committed.
it.each([
  ["", Option.none()],
  ["rotate", Option.some("rotate")],
] as const)(
  "replays the saved boundary before reporting peer close reason %j",
  (reason, expected) => {
    const fixture = scriptedSocket((socket) => {
      socket.open();
      socket.message(commitFrame(4));
      socket.message(commitFrame(9));
      socket.peerClose(1000, reason);
    });

    const program = Effect.gen(function* () {
      const events = XrpcClient.subscribe(feed, {
        origin,
        params: { cursor: 4 },
      });

      const received: Array<Message> = [];

      const failure = yield* Effect.flip(
        Stream.runForEach(events, (event) =>
          Effect.sync(() => received.push(event)),
        ),
      );

      expect(received).toEqual([commit(4), commit(9)]);
      expect(failure).toMatchObject({
        _tag: "XrpcSubscriptionError",
        reason: {
          _tag: "Closed",
          code: 1000,
          closeReason: expected,
        },
      });
      expect(Arr.map(fixture.connections, ({ url }) => url.search)).toEqual([
        "?cursor=4",
      ]);
    });

    return Effect.runPromise(withSocket(program, fixture.construct));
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
    const output: Array<Message> = [];

    const error = yield* Effect.flip(
      Stream.runForEach(
        XrpcClient.subscribe(feed, { origin, params: {} }),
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
        error: {
          _tag: "Declared",
          code: "FutureCursor",
          message: Option.some("ahead"),
        },
      },
    });
    expect(fixture.connections[0]?.socket.clientCloses).toEqual([1000]);
  });

  return Effect.runPromise(withSocket(program, fixture.construct));
});

it.each([
  [
    "text frame",
    "not binary",
    "Frame",
    { message: "Expected a binary XRPC WebSocket message." },
  ],
  [
    "truncated CBOR header",
    new Uint8Array([0xa1]),
    "Frame",
    {
      message: "Invalid XRPC frame.",
      cause: { annotations: { message: "Truncated CBOR item." } },
    },
  ],
  [
    "extra CBOR object",
    new Uint8Array([0xa1, 0x62, 0x6f, 0x70, 0x01, 0xa0, 0xa0]),
    "Frame",
    {
      message: "Invalid XRPC frame.",
      cause: { annotations: { message: "Unexpected trailing CBOR data." } },
    },
  ],
  [
    "missing message tag",
    frame({ op: 1 }, {}),
    "Frame",
    { message: "Missing XRPC message type." },
  ],
  [
    "wrong payload for known tag",
    frame({ op: 1, t: "#commit" }, { seq: "invalid", blocks }),
    "Message",
    {},
  ],
] as const)(
  "fails on %s and closes the attempt",
  (_description, bytes, tag, detail) => {
    const fixture = scriptedSocket((socket) => {
      socket.open();
      socket.message(bytes);
    });

    const program = Effect.gen(function* () {
      const error = yield* Effect.flip(
        Stream.runDrain(XrpcClient.subscribe(feed, { origin, params: {} })),
      );

      expect(error).toMatchObject({
        _tag: "XrpcSubscriptionError",
        reason: {
          _tag: tag,
          cause: {
            _tag: tag === "Frame" ? "XrpcFrameDecodingError" : "SchemaError",
            ...detail,
          },
        },
      });
      expect(fixture.connections[0]?.socket.clientCloses).toEqual([1000]);
    });

    return Effect.runPromise(withSocket(program, fixture.construct));
  },
);

it("rejects an invalid cursor before opening the WebSocket", () => {
  const fixture = scriptedSocket((socket) => socket.open());

  const program = Effect.gen(function* () {
    const error = yield* Effect.flip(
      Stream.runDrain(
        XrpcClient.subscribe(feed, { origin, params: { cursor: -1 } }),
      ),
    );

    expect(error).toMatchObject({ _tag: "XrpcRequestError", reason: "params" });
    expect(fixture.connections).toHaveLength(0);
  });

  return Effect.runPromise(withSocket(program, fixture.construct));
});

it("reports a constructor failure through the stream error channel", () => {
  const message = "Socket construction failed";

  const program = Effect.gen(function* () {
    const error = yield* Effect.flip(
      Stream.runDrain(XrpcClient.subscribe(feed, { origin, params: {} })),
    );

    expect(error).toMatchObject({
      _tag: "XrpcSubscriptionError",
      reason: { _tag: "Open", cause: { message } },
    });
  });

  return Effect.runPromise(withSocket(program, () => assert.fail(message)));
});

const FeedRoutes = XrpcServer.group("feed", feed);

function withRouter(handler: FeedHandler) {
  return HttpRouter.toHttpEffect(
    XrpcServer.layer(FeedRoutes, (builder) => builder.handle(feed, handler)),
  );
}

function serverSocket() {
  const frames: Array<Uint8Array> = [];
  const peerClosed = Deferred.makeUnsafe<never, Socket.SocketError>();
  const released = Latch.makeUnsafe();
  const sent = Latch.makeUnsafe();

  const write = (message: Uint8Array | string | Socket.CloseEvent) =>
    Effect.sync(() => {
      assert.instanceOf(message, Uint8Array);
      frames.push(message);
      sent.openUnsafe();
    });

  const socket = Socket.make({
    reader: Effect.acquireRelease(
      Effect.sync(() => ({
        pull: Deferred.await(peerClosed),
        upgrade: Socket.SocketUpgradeError.unsupported,
      })),
      () => released.open,
    ),
    writer: Effect.succeed({
      write,
      writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
    }),
  });

  return { socket, messages: frames, peerClosed, released, sent };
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

  const group = XrpcServer.group("counts", events);
  const counts = Data.taggedEnum<Xrpc.SubscriptionMessage<typeof events>>();

  const roundTrip = Effect.fnUntraced(function* (n: bigint) {
    const event = counts["#counts"]({
      payload: { values: [-limit, -n, n, limit - 1n] },
    });

    const routes = XrpcServer.layer(group, (builder) =>
      builder.handle(events, () => Stream.make(event)),
    );

    const app = yield* HttpRouter.toHttpEffect(routes);

    const socket = serverSocket();
    yield* Effect.provideService(
      app,
      HttpServerRequest.HttpServerRequest,
      request("", socket.socket),
    );

    const incoming = XrpcClient.subscribe(events, { origin });

    const received = yield* Stream.runCollect(Stream.take(incoming, 1)).pipe(
      Effect.provideService(
        Socket.WebSocketConstructor,
        replay(socket.messages),
      ),
    );

    return Equal.equals(received, [event]);
  }, Effect.scoped);

  return check(magnitude, roundTrip, 30).pipe(Effect.runPromise);
});

class Sender extends Context.Service<Sender, string>()("test/Sender") {}

class Receiver extends Context.Service<Receiver, string>()("test/Receiver") {}

it("uses the handler's encoder and the subscriber's decoder for the same message", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const released = yield* Latch.make();

      const name = Schema.String.pipe(
        Schema.decode({
          encode: SchemaGetter.transformEffect((value) =>
            Effect.map(Sender, (prefix) => prefix + value),
          ),
          decode: SchemaGetter.transformEffect((value) =>
            Effect.acquireRelease(
              Effect.map(Receiver, (prefix) => prefix + value),
              () => released.open,
            ),
          ),
        }),
      );

      const events = Xrpc.subscription(feed.nsid, {
        message: { "#info": Schema.Struct({ name }) },
      });

      const group = XrpcServer.group("events", events);

      const routes = XrpcServer.layer(group, (builder) =>
        builder.handle(events, () =>
          Stream.make(messages["#info"]({ payload: { name: "hello" } })),
        ),
      );

      expectTypeOf<Layer.Services<typeof routes>>().toEqualTypeOf<
        Sender | HttpRouter.HttpRouter
      >();
      const socket = serverSocket();

      const app = yield* HttpRouter.toHttpEffect(
        routes.pipe(Layer.provide(Layer.succeed(Sender, "sent:"))),
      );

      yield* Effect.provideService(
        app,
        HttpServerRequest.HttpServerRequest,
        request("", socket.socket),
      );

      const other = Xrpc.subscription("com.example.repos.state", {
        message: { "#ready": Schema.Struct({}) },
      });

      const subscribe = (endpoint: typeof events | typeof other) =>
        XrpcClient.subscribe(endpoint, { origin });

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

      expect(released.isOpen()).toBe(true);
      expect(received).toEqual([
        { _tag: "#info", payload: { name: "received:sent:hello" } },
      ]);
    }).pipe(Effect.scoped),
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
  ).pipe(Effect.runPromise));

it("mounts typed subscription handlers and frames their declared failures after upgrade", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = serverSocket();

        const app = yield* withRouter(({ params }) => {
          expectTypeOf(params).toEqualTypeOf<{ readonly cursor?: number }>();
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
        yield* fixture.released.await.pipe(Effect.timeout("2 seconds"));
      }),
    ),
  ));

function captureLogs(...labels: Array<string>) {
  const logs: Array<unknown> = [];

  const logger = Logger.make(({ message, fiber }) => {
    if (Arr.every(labels, (label) => Arr.ensure(message).includes(label)))
      logs.push(fiber.getRef(References.CurrentLogAnnotations));
  });

  return { logs, logger };
}

it("logs a subscription defect without exposing its details in the frame", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = serverSocket();

        const app = yield* withRouter(() =>
          Stream.die("private stream failure"),
        );

        const { logs, logger } = captureLogs("private stream failure");

        yield* app.pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            request("?cursor=7", fixture.socket),
          ),
          Effect.withLogger(logger),
        );

        expect(logs).toMatchObject([{ nsid: feed.nsid }]);
        expect(fixture.messages).toEqual([
          yield* Schema.decodeEffect(Schema.Uint8ArrayFromHex)(
            "a1626f7020a1656572726f7273496e7465726e616c5365727665724572726f72",
          ),
        ]);
      }),
    ),
  ));

it.each([
  [
    "a declared error message",
    Stream.fail(XrpcServer.error("FutureCursor", { message: "\uD800" })),
    "Invalid XRPC error payload.",
  ],
  [
    "an event payload",
    Stream.make(messages["#info"]({ payload: { name: "\uD800" } })),
    "Invalid XRPC payload.",
  ],
] as const)(
  "sends InternalServerError when %s cannot be encoded",
  (_, events, detail) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fixture = serverSocket();

          const app = yield* withRouter(() => events);

          const { logs, logger } = captureLogs(
            "XRPC frame encoding failed",
            detail,
          );

          yield* app.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              request("?cursor=7", fixture.socket),
            ),
            Effect.withLogger(logger),
            Effect.scoped,
          );

          expect(logs).toMatchObject([{ nsid: feed.nsid }]);
          // { op: -1 } followed by { error: "InternalServerError" }.
          expect(fixture.messages).toEqual([
            yield* Schema.decodeEffect(Schema.Uint8ArrayFromHex)(
              "a1626f7020a1656572726f7273496e7465726e616c5365727665724572726f72",
            ),
          ]);
          yield* fixture.released.await.pipe(Effect.timeout("2 seconds"));
        }),
      ),
    ),
);

it("reports a failed socket upgrade without starting the handler", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const app = yield* withRouter(() =>
          assert.fail("handler must not run"),
        );

        const { logs, logger } = captureLogs("XRPC socket upgrade failed");

        const incoming = HttpServerRequest.fromWeb(
          new Request(origin + path, { headers: { upgrade: "websocket" } }),
        );

        const response = yield* app.pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, incoming),
          Effect.withLogger(logger),
        );

        expect(response.status).toBe(500);
        expect(logs).toMatchObject([{ nsid: feed.nsid }]);
      }),
    ),
  ));

it("rejects requests with the wrong method, no upgrade, or a malformed cursor before starting the handler", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = serverSocket();

        const app = yield* withRouter(() => {
          assert.fail("handler must not run");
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

it.each([1000, 1001, 1005, 1006])(
  "interrupts a waiting server stream on close %i and reports only unexpected failures",
  (code) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fixture = serverSocket();
          const handlerReleased = yield* Latch.make();

          const app = yield* withRouter(() =>
            Stream.make(commit(7)).pipe(
              Stream.concat(Stream.never),
              Stream.ensuring(handlerReleased.open),
            ),
          );

          const { logs: warnings, logger } = captureLogs(
            "XRPC subscription socket failed",
          );

          const running = yield* Effect.forkChild(
            Effect.provideService(
              app,
              HttpServerRequest.HttpServerRequest,
              request("", fixture.socket),
            ).pipe(Effect.withLogger(logger)),
          );

          yield* fixture.sent.await.pipe(Effect.timeout("2 seconds"));
          yield* Deferred.fail(
            fixture.peerClosed,
            new Socket.SocketError({
              reason: new Socket.SocketCloseError({ code }),
            }),
          );
          yield* Fiber.join(running);
          expect(warnings).toMatchObject(
            code === 1006 ? [{ nsid: feed.nsid }] : [],
          );
          yield* handlerReleased.await.pipe(Effect.timeout("2 seconds"));
          yield* fixture.released.await.pipe(Effect.timeout("2 seconds"));
        }),
      ),
    ),
);
