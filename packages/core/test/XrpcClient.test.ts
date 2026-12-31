// https://atproto.com/specs/xrpc
import { check } from "./support/properties.js";
import { frame, scriptedSocket } from "./support/socket.js";
import { type Fetch, web, withXrpcClient } from "./support/http.js";
import {
  Array as Arr,
  Context,
  Inspectable,
  Effect,
  Option,
  Record as Rec,
  Result,
  Schema,
  SchemaGetter,
  Stream,
} from "effect";
import type { Scope } from "effect/Scope";
import { Socket } from "effect/socket";
import { FetchHttpClient } from "effect/http";
import { assert, expect, expectTypeOf, it, vi } from "vitest";
import { Xrpc, XrpcClient } from "../src/index.js";

const isUrl = Schema.is(Schema.instanceOf(URL));

const profile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Schema.String }),
  output: Xrpc.json(
    Schema.Struct({
      did: Schema.String,
      handle: Schema.String,
    }),
  ),
});

const record = Xrpc.query("com.atproto.repo.getRecord", {
  params: Schema.Struct({
    repo: Schema.String,
    collection: Schema.String,
    rkey: Schema.String,
  }),
  output: Xrpc.json(
    Schema.Struct({ uri: Schema.String, value: Schema.Unknown }),
  ),
});

const options = {
  origin: "https://public.api.bsky.app",
  params: { actor: "a&b.test" },
};

const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const postUri = `at://${did}/app.bsky.feed.post/3jui7kd2z2y2e`;

const queryProfile = Effect.gen(function* () {
  const client = yield* XrpcClient.Client;
  const query = client.query(profile, options);
  expectTypeOf(query).toEqualTypeOf<
    Effect.Effect<
      { readonly did: string; readonly handle: string },
      XrpcClient.UnaryError<never>
    >
  >();

  return yield* query;
});

const run = <A, E>(
  program: Effect.Effect<A, E, XrpcClient.Client>,
  request: Fetch,
) =>
  program.pipe(
    withXrpcClient,
    Effect.provideService(FetchHttpClient.Fetch, request),
  );

it("reads a profile from an AppView and a record from a PDS through one service", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(Response.json({ did, handle: "bsky.app" }))
        .mockResolvedValueOnce(
          Response.json({
            uri: postUri,
            value: { $type: "app.bsky.feed.post", text: "hello" },
          }),
        );

      const result = yield* run(
        Effect.gen(function* () {
          const client = yield* XrpcClient.Client;
          const actor = yield* queryProfile;

          const post = yield* client.query(record, {
            origin: "https://pds.example.com/",
            params: {
              repo: actor.did,
              collection: "app.bsky.feed.post",
              rkey: "3jui7kd2z2y2e",
            },
          });

          return { actor, post };
        }),
        request,
      );

      expect(result).toEqual({
        actor: { did, handle: "bsky.app" },
        post: {
          uri: postUri,
          value: { $type: "app.bsky.feed.post", text: "hello" },
        },
      });
      const [appViewCall, pdsCall] = request.mock.calls;
      expect(appViewCall?.[0]).toHaveProperty(
        "href",
        "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=a%26b.test",
      );
      expect(appViewCall?.[1]).toMatchObject({
        method: "GET",
        headers: { accept: "application/json" },
      });
      const url = pdsCall?.[0];

      if (!isUrl(url)) assert.fail("Expected a request URL.");

      expect(url.origin).toBe("https://pds.example.com");
      expect(url.pathname).toBe("/xrpc/com.atproto.repo.getRecord");
      expect(url.searchParams.size).toBe(3);
      expect(Rec.fromEntries(url.searchParams)).toEqual({
        repo: did,
        collection: "app.bsky.feed.post",
        rkey: "3jui7kd2z2y2e",
      });
      expect(pdsCall?.[1]?.method).toBe("GET");
    }),
  ));

it("encodes repeated keys and booleans and omits absent parameters", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi
        .fn<Fetch>()
        .mockResolvedValue(
          Response.json(
            { labels: [] },
            { headers: { "content-type": "application/json; charset=utf-8" } },
          ),
        );

      const labels = Xrpc.query("com.example.labels.query", {
        params: Schema.Struct({
          uriPatterns: Schema.Array(Schema.String),
          includeExpired: Schema.Boolean,
          cursor: Schema.optionalKey(Schema.String),
        }),
        output: Xrpc.json(
          Schema.Struct({ labels: Schema.Array(Schema.Unknown) }),
        ),
      });

      const result = yield* run(
        Effect.gen(function* () {
          const client = yield* XrpcClient.Client;

          return yield* client.query(labels, {
            origin: options.origin,
            params: {
              uriPatterns: ["at://first*", "at://last*"],
              includeExpired: false,
            },
          });
        }),
        request,
      );

      expect(result).toEqual({ labels: [] });
      const call = request.mock.calls[0];
      const url = call?.[0];

      if (!isUrl(url)) assert.fail("Expected a request URL.");

      expect(url.origin).toBe(options.origin);
      expect(url.pathname).toBe("/xrpc/com.example.labels.query");
      expect(url.searchParams.getAll("uriPatterns")).toEqual([
        "at://first*",
        "at://last*",
      ]);
      expect(url.searchParams.getAll("includeExpired")).toEqual(["false"]);
      expect(url.searchParams.has("cursor")).toBe(false);
    }),
  ));

it.each([
  ["https://public.api.bsky.app/xrpc", profile.nsid, options.params, "origin"],
  [
    "https://user:secret@public.api.bsky.app",
    profile.nsid,
    options.params,
    "origin",
  ],
  [options.origin, "app.bsky.actor.getProfile?x=y", options.params, "nsid"],
  [options.origin, profile.nsid, { actor: "" }, "params"],
] as const)(
  "checks the origin, NSID and parameters before sending",
  (origin, nsid, params, reason) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const request = vi.fn<Fetch>();

        const result = yield* run(
          Effect.gen(function* () {
            const client = yield* XrpcClient.Client;

            return yield* client.query(
              {
                ...profile,
                nsid,
                params: Schema.Struct({ actor: Schema.NonEmptyString }),
              },
              { origin, params },
            );
          }).pipe(Effect.result),
          request,
        );

        expect(Result.isFailure(result) && result.failure).toMatchObject({
          _tag: "XrpcRequestError",
          reason,
        });
        expect(request).not.toHaveBeenCalled();
      }),
    ),
);

it("keeps absent remote metadata distinct from an empty message", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi
        .fn<Fetch>()
        .mockResolvedValueOnce(
          Response.json({ error: "Missing" }, { status: 400 }),
        )
        .mockResolvedValueOnce(
          Response.json({ error: "Missing", message: "" }, { status: 400 }),
        );

      const absent = yield* run(Effect.flip(queryProfile), request);
      const empty = yield* run(Effect.flip(queryProfile), request);

      expect(absent).toMatchObject({
        _tag: "XrpcRemoteError",
        retryAfter: Option.none(),
        reason: { message: Option.none() },
      });
      expect(empty).toMatchObject({
        _tag: "XrpcRemoteError",
        reason: { message: Option.some("") },
      });
    }),
  ));

it("preserves remote status, error name and Retry-After", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi.fn<Fetch>().mockResolvedValue(
        Response.json(
          { error: "FutureError", message: "Try later" },
          {
            status: 429,
            headers: { "retry-after": "9" },
          },
        ),
      );

      const result = yield* run(queryProfile.pipe(Effect.result), request);
      expect(Result.isFailure(result) && result.failure).toMatchObject({
        _tag: "XrpcRemoteError",
        status: 429,
        reason: {
          _tag: "Undeclared",
          code: "FutureError",
          message: Option.some("Try later"),
        },
        retryAfter: Option.some("9"),
      });
    }),
  ));

it.each([
  ["<bad gateway>", "text/html", 502, "error-envelope"],
  ["{}", "application/json", 400, "error-envelope"],
  ["{}", "text/plain", 200, "media-type"],
  ["{", "application/json", 200, "body"],
  ["{}", "application/json", 200, "schema"],
] as const)(
  "classifies invalid HTTP and JSON responses",
  (body, type, status, reason) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const request = vi
          .fn<Fetch>()
          .mockResolvedValue(
            new Response(body, { status, headers: { "content-type": type } }),
          );

        const result = yield* run(queryProfile.pipe(Effect.result), request);
        expect(Result.isFailure(result) && result.failure).toMatchObject({
          _tag: "XrpcResponseError",
          mediaType: Option.some(type),
          status,
          reason,
        });
      }),
    ),
);

it("reports a failed HTTP transport separately", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi
        .fn<Fetch>()
        .mockRejectedValue({ code: "ECONNREFUSED" });

      const result = yield* run(queryProfile.pipe(Effect.result), request);
      expect(Result.isFailure(result) && result.failure).toMatchObject({
        _tag: "XrpcTransportError",
      });
    }),
  ));

class DisplayPrefix extends Context.Service<DisplayPrefix, string>()(
  "test/DisplayPrefix",
) {}

class ActorPrefix extends Context.Service<ActorPrefix, string>()(
  "test/ActorPrefix",
) {}

const prefixed = <R>(service: Effect.Effect<string, never, R>) =>
  Schema.String.pipe(
    Schema.decode({
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.transformEffect((value) =>
        Effect.map(service, (prefix) => prefix + value),
      ),
    }),
  );

it("uses the caller's encoder for procedure parameters and JSON input", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const save = Xrpc.procedure("com.example.profile.save", {
        params: Schema.Struct({ actor: prefixed(ActorPrefix) }),
        input: Xrpc.json(Schema.Struct({ handle: prefixed(DisplayPrefix) })),
      });

      const request = vi.fn<Fetch>().mockResolvedValue(new Response());

      const call = XrpcClient.procedure(save, {
        origin: options.origin,
        params: { actor: "alice" },
        input: { handle: "bob" },
      });

      expectTypeOf<Effect.Services<typeof call>>().toEqualTypeOf<
        XrpcClient.Client | ActorPrefix | DisplayPrefix
      >();
      yield* call.pipe(
        Effect.provideService(ActorPrefix, "did:"),
        Effect.provideService(DisplayPrefix, "@"),
        Effect.provideService(FetchHttpClient.Fetch, request),
      );

      const args = request.mock.calls[0];
      assert.isDefined(args);
      const sent = new Request(...args);
      expect(new URL(sent.url).searchParams.get("actor")).toBe("did:alice");
      expect(yield* web(() => sent.json())).toEqual({
        handle: "@bob",
      });
    }).pipe(withXrpcClient),
  ));

const scopedHandle = (onRelease: () => void) =>
  Schema.String.pipe(
    Schema.decode({
      decode: SchemaGetter.transformEffect((value) =>
        Effect.gen(function* () {
          const prefix = yield* DisplayPrefix;
          yield* Effect.acquireRelease(Effect.void, () =>
            Effect.sync(onRelease),
          );

          return prefix + value;
        }),
      ),
      encode: SchemaGetter.passthrough(),
    }),
  );

it("keeps the response schema's services and resource lifetime in the caller", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let released = false;

      const handle = scopedHandle(() => {
        released = true;
      });

      const request = vi
        .fn<Fetch>()
        .mockResolvedValue(Response.json({ handle: "bsky.app" }));

      const program = Effect.gen(function* () {
        const query = XrpcClient.query(
          { ...profile, output: Xrpc.json(Schema.Struct({ handle })) },
          options,
        );

        expectTypeOf(query).toEqualTypeOf<
          Effect.Effect<
            { readonly handle: string },
            XrpcClient.UnaryError<never>,
            XrpcClient.Client | DisplayPrefix | Scope
          >
        >();
        expect(yield* query).toEqual({ handle: "@bsky.app" });
        expect(released).toBe(false);
      }).pipe(Effect.provideService(DisplayPrefix, "@"), Effect.scoped);

      yield* run(program, request);
      expect(released).toBe(true);
    }),
  ));

it("retains results and services when choosing a query at runtime", () =>
  Effect.runPromise(
    run(
      Effect.gen(function* () {
        const client = yield* XrpcClient.Client;
        const { origin } = options;

        const named = Xrpc.query("com.example.profile.name", {
          output: Xrpc.json(scopedHandle(vi.fn())),
        });

        const empty = Xrpc.query(named.nsid, {});

        const photo = Xrpc.query("com.example.profile.photo", {
          output: Xrpc.bytes("image/png"),
        });

        const read = (enabled: boolean) =>
          client.query(enabled ? named : empty, { origin });

        const download = (endpoint: typeof photo | typeof empty) =>
          client.query(endpoint, { origin });

        const call = read(true);
        const noBody = client.query(empty, { origin });

        type NoBody = Effect.Success<typeof noBody>;

        expectTypeOf<NoBody>().toBeVoid();

        expectTypeOf<Effect.Success<typeof call>>().toEqualTypeOf<
          string | NoBody
        >();
        expectTypeOf<Effect.Services<typeof call>>().toEqualTypeOf<
          DisplayPrefix | Scope
        >();
        expectTypeOf<
          Effect.Success<ReturnType<typeof download>>
        >().toEqualTypeOf<Xrpc.ByteBody<XrpcClient.ResponseError> | NoBody>();
        expectTypeOf<
          Effect.Services<ReturnType<typeof download>>
        >().toEqualTypeOf<Scope>();

        const result = yield* call.pipe(
          Effect.provideService(DisplayPrefix, "@"),
          Effect.scoped,
        );

        expect(result).toBe("@alice");
      }),
      vi.fn<Fetch>().mockResolvedValue(Response.json("alice")),
    ),
  ));

it("requires arguments accepted by every possible query", () => {
  const named = Xrpc.query(profile.nsid, {
    params: Schema.Struct({ name: Schema.String }),
    output: Xrpc.json(Schema.String),
  });

  const choose = (
    query: XrpcClient.Query,
    endpoint: typeof named | typeof profile,
  ) => {
    return query(endpoint, {
      origin: "https://example.test",
      // @ts-expect-error -- A runtime choice must accept these parameters on both branches.
      params: { name: "bob" },
    });
  };

  expectTypeOf(choose).toBeFunction();
});

// https://atproto.com/specs/event-stream
it("takes one event with only a WebSocket constructor and closes the socket", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const events = Xrpc.subscription("com.example.notes.events", {
        message: { "#ready": Schema.Struct({ seq: Schema.Int }) },
        errors: ["FutureCursor"],
      });

      const fixture = scriptedSocket((socket) => {
        socket.open();
        socket.message(frame({ op: 1, t: "#ready" }, { seq: 5 }));
      });

      const stream = XrpcClient.subscribe(events, { origin: options.origin });
      expectTypeOf(stream).toEqualTypeOf<
        Stream.Stream<
          Xrpc.SubscriptionMessage<typeof events>,
          | XrpcClient.RequestError
          | XrpcClient.SubscriptionError<"FutureCursor">,
          Socket.WebSocketConstructor
        >
      >();
      expect(fixture.connections).toHaveLength(0);

      const first = yield* Stream.runHead(stream).pipe(
        Effect.provideService(Socket.WebSocketConstructor, fixture.construct),
      );

      expect(Option.getOrUndefined(first)).toMatchObject({
        _tag: "#ready",
        payload: { seq: 5 },
      });
      expect(fixture.connections[0]?.socket.clientCloses).toEqual([1000]);
    }),
  ));

// https://atproto.com/specs/oauth — resource server nonce and authorization failures.
const origin = "https://pds.example.com";
const nonce = { "DPoP-Nonce": "resource-nonce" };

const create = Xrpc.procedure("com.example.record.create", {
  input: Xrpc.json(Schema.Struct({ count: Schema.FiniteFromString })),
  output: Xrpc.json(Schema.Struct({ count: Schema.FiniteFromString })),
  errors: ["Denied"] as const,
});

const get = Xrpc.query("com.example.record.get", {
  params: Schema.Struct({ key: Schema.String }),
  output: Xrpc.json(Schema.Struct({ count: Schema.FiniteFromString })),
});

it("restricts session clients to buffered queries and procedures", () => {
  const download = Xrpc.query("com.example.avatar.download", {
    output: Xrpc.bytes("image/png"),
  });

  expectTypeOf(download).not.toExtend<Parameters<XrpcClient.SessionQuery>[0]>();
  expectTypeOf<XrpcClient.SessionClient>().not.toHaveProperty("subscribe");
});

it("sends schema-encoded writes and queries to the verified PDS", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const send = vi
        .fn<XrpcClient.Session<never>["send"]>()
        .mockImplementation(() =>
          Effect.succeed(Response.json({ count: "5" }, { headers: nonce })),
        );

      const account = yield* XrpcClient.fromSession({ origin, send });

      const writeOptions = {
        origin: "https://elsewhere.example.com",
        input: { count: 5 },
      };

      const operation = account.procedure(create, writeOptions);

      expectTypeOf(operation).toEqualTypeOf<
        Effect.Effect<
          { readonly count: number },
          | XrpcClient.UnaryError<"Denied">
          | XrpcClient.SessionTransportError<never>
        >
      >();

      expect(yield* operation).toEqual({ count: 5 });
      expect(yield* account.query(get, { params: { key: "a&b" } })).toEqual({
        count: 5,
      });

      const [write, read] = send.mock.calls;

      expect(write?.[0]).toBe(`${origin}/xrpc/${create.nsid}`);
      expect(write?.[1]).toMatchObject({
        method: "POST",
        body: '{"count":"5"}',
        credentials: "omit",
        redirect: "error",
      });
      expect(write?.[1]?.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(write?.[1]?.headers).get("content-type")).toBe(
        "application/json",
      );
      expect(read?.[0]).toBe(`${origin}/xrpc/${get.nsid}?key=a%26b`);
      expect(read?.[1]?.method).toBe("GET");
    }),
  ));

it.each([
  "https://pds.example.com/xrpc",
  "https://user:password@pds.example.com",
  "http://pds.example.com",
  "http://127.evil.example.com",
  "file:///",
])("rejects the PDS origin %s before invoking the transport", (invalidOrigin) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const send = vi.fn<XrpcClient.Session<never>["send"]>();

      const failure = yield* Effect.flip(
        XrpcClient.fromSession({ origin: invalidOrigin, send }),
      );

      expect(failure).toBeInstanceOf(XrpcClient.SessionOriginError);
      expect(failure._tag).toBe("XrpcSessionOriginError");
      expect(send).not.toHaveBeenCalled();
    }),
  ),
);

// https://atproto.com/specs/xrpc#service-proxying and https://atproto.com/specs/label
it("merges duplicate labelers with redaction winning only on the routed call", () =>
  check(
    Schema.NonEmptyArray(Schema.Boolean).check(Schema.isMaxLength(8)),
    (flags) =>
      Effect.gen(function* () {
        const requests: Array<Headers> = [];

        const account = yield* XrpcClient.fromSession({
          origin,
          send: (_, init) =>
            Effect.sync(() => {
              requests.push(new Headers(init.headers));

              return Response.json({ count: "5" }, { headers: nonce });
            }),
        });

        const labeler = "did:web:first.example";

        const routing: XrpcClient.SessionRouting = {
          proxy: { did: "did:web:service.example", service: "a_service" },
          labelers: [
            { did: labeler },
            { did: "did:web:second.example" },
            ...Arr.map(flags, (redact) => ({ did: labeler, redact }) as const),
          ],
        };

        yield* account.query(get, { params: { key: "a" }, routing });
        yield* account.query(get, { params: { key: "b" } });

        const [first, plain] = requests;
        const expected = flags.includes(true) ? labeler + ";redact" : labeler;

        return (
          first?.get("atproto-proxy") === "did:web:service.example#a_service" &&
          first.get("atproto-accept-labelers") ===
            expected + ", did:web:second.example" &&
          plain?.get("atproto-proxy") === null &&
          plain.get("atproto-accept-labelers") === null
        );
      }),
  ).pipe(Effect.runPromise));

it("rejects malformed routing before dispatch", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const send = vi.fn<XrpcClient.Session<never>["send"]>();
      const account = yield* XrpcClient.fromSession({ origin, send });

      const routes: ReadonlyArray<XrpcClient.SessionRouting> = [
        { proxy: { did: "did:web:pds.example#other", service: "view" } },
        { proxy: { did: "did:web:pds.example", service: "#view" } },
        {
          proxy: { did: "did:web:pds.example", service: "view\r\nX-Test: yes" },
        },
        { labelers: [{ did: "did:web:a.example,did:web:b.example" }] },
      ];

      const failures = yield* Effect.forEach(routes, (routing) =>
        Effect.flip(
          account.procedure(create, { input: { count: 1 }, routing }),
        ),
      );

      for (const error of failures) {
        expect(error).toMatchObject({
          _tag: "XrpcSessionTransportError",
          reason: { _tag: "InvalidRouting" },
        });
      }

      expect(send).not.toHaveBeenCalled();
    }),
  ));

it.each([301, 302, 303, 307, 308])(
  "rejects a raw HTTP %i from a session even with a nonce",
  (status) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const cancel = vi.fn();

        const send = vi.fn(() =>
          Effect.succeed(
            new Response(new ReadableStream({ cancel }), {
              status,
              headers: { ...nonce, Location: "https://elsewhere.example" },
            }),
          ),
        );

        const account = yield* XrpcClient.fromSession({ origin, send });

        const error = yield* Effect.flip(
          account.query(get, { params: { key: "a" } }),
        );

        expect(error).toMatchObject({
          _tag: "XrpcSessionTransportError",
          reason: { _tag: "Redirect" },
        });
        expect(cancel).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledOnce();
      }),
    ),
);

it.each(["succeeds", "fails"])(
  "reports a missing resource-server nonce when response cancellation %s",
  (cancellation) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const cancel = vi.fn();

        if (cancellation === "fails")
          cancel.mockRejectedValueOnce({ message: "Cancellation failed" });

        const send = vi.fn(() =>
          Effect.succeed(new Response(new ReadableStream({ cancel }))),
        );

        const account = yield* XrpcClient.fromSession({ origin, send });

        const failure = yield* Effect.flip(
          account.procedure(create, { input: { count: 5 } }),
        );

        expect(failure).toBeInstanceOf(XrpcClient.SessionTransportError);
        expect(failure).toMatchObject({
          _tag: "XrpcSessionTransportError",
          reason: { _tag: "MissingNonce" },
        });
        expect(cancel).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledOnce();
      }),
    ),
);

it("lets session callers catch an adapter failure and inspect its original cause", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const cause = { message: "Session unavailable" };

      const account = yield* XrpcClient.fromSession({
        origin,
        send: () => Effect.fail(cause),
      });

      const result = yield* account
        .query(get, { params: { key: "self" } })
        .pipe(
          Effect.catchReason("XrpcSessionTransportError", "Send", (reason) => {
            expectTypeOf(reason.cause).toEqualTypeOf<typeof cause>();
            expect(reason.cause).toBe(cause);

            return Effect.succeed("recovered");
          }),
        );

      expect(result).toBe("recovered");
    }),
  ));

it("leaves authorization failures visible and attempts the write once", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const send = vi.fn(() =>
        Effect.succeed(
          Response.json({ error: "Denied" }, { status: 403, headers: nonce }),
        ),
      );

      const account = yield* XrpcClient.fromSession({ origin, send });

      const failure = yield* Effect.flip(
        account.procedure(create, { input: { count: 5 } }),
      );

      expect(failure).toBeInstanceOf(XrpcClient.RemoteError);
      expect(failure).toHaveProperty("status", 403);
      expect(failure).toHaveProperty("reason._tag", "Declared");
      expect(failure).toHaveProperty("reason.code", "Denied");
      expect(send).toHaveBeenCalledOnce();
    }),
  ));

it("separates OAuth binding errors from sanitized send failures", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const rejection = { message: "private provider failure" };

      const session = {
        did,
        getTokenInfo: vi
          .fn<XrpcClient.OAuthSession["getTokenInfo"]>()
          .mockResolvedValue({ aud: origin, sub: did, scope: "atproto" }),
        fetchHandler: vi
          .fn<XrpcClient.OAuthSession["fetchHandler"]>()
          .mockRejectedValue(rejection),
      };

      const bind = XrpcClient.fromOAuthSession(session);
      expectTypeOf<
        Effect.Success<typeof bind>
      >().toEqualTypeOf<XrpcClient.OAuthAccount>();
      expectTypeOf<Effect.Error<typeof bind>>().toEqualTypeOf<
        XrpcClient.OAuthSessionError | XrpcClient.SessionOriginError
      >();
      const account = yield* bind;
      const attempt = account.client.query(get, { params: { key: "self" } });
      expectTypeOf<Effect.Error<typeof attempt>>().toEqualTypeOf<
        | XrpcClient.UnaryError<never>
        | XrpcClient.SessionTransportError<XrpcClient.OAuthSendError>
      >();
      const failure = yield* Effect.flip(attempt);
      expect(failure).toMatchObject({
        _tag: "XrpcSessionTransportError",
        reason: { _tag: "Send", cause: { _tag: "XrpcOAuthSendError" } },
      });
      expect(Inspectable.toStringUnknown(failure)).not.toContain(
        rejection.message,
      );

      const invalid = yield* Effect.flip(
        XrpcClient.fromOAuthSession({
          ...session,
          getTokenInfo: vi
            .fn<XrpcClient.OAuthSession["getTokenInfo"]>()
            .mockRejectedValue(rejection),
        }),
      );

      expect(invalid).toMatchObject({
        _tag: "XrpcOAuthSessionError",
        reason: "token-info",
      });
    }),
  ));
