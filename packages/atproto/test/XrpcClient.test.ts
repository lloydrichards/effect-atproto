// https://atproto.com/specs/xrpc
import { type Fetch, web, withXrpcClient } from "./support/http.js";
import {
  Context,
  Effect,
  Option,
  Record as Rec,
  Result,
  Schema,
  SchemaGetter,
} from "effect";
import type { Scope } from "effect/Scope";
import { FetchHttpClient } from "effect/http";
import { assert, expect, expectTypeOf, it, vi } from "vitest";
import {
  Xrpc,
  XrpcBody,
  XrpcClient,
  type XrpcError,
  type XrpcResponseError,
} from "../src/index.js";

const isUrl = Schema.is(Schema.instanceOf(URL));

const profile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Schema.String }),
  output: XrpcBody.json(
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
  output: XrpcBody.json(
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
  const client = yield* XrpcClient;
  const query = client.query(profile, options);
  expectTypeOf(query).toEqualTypeOf<
    Effect.Effect<
      { readonly did: string; readonly handle: string },
      XrpcError<never>
    >
  >();

  return yield* query;
});

const run = <A, E>(program: Effect.Effect<A, E, XrpcClient>, request: Fetch) =>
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
          const client = yield* XrpcClient;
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
        output: XrpcBody.json(
          Schema.Struct({ labels: Schema.Array(Schema.Unknown) }),
        ),
      });

      const result = yield* run(
        Effect.gen(function* () {
          const client = yield* XrpcClient;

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
            const client = yield* XrpcClient;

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
        input: XrpcBody.json(
          Schema.Struct({ handle: prefixed(DisplayPrefix) }),
        ),
      });

      const request = vi.fn<Fetch>().mockResolvedValue(new Response());
      const client = yield* XrpcClient;

      const call = client.procedure(save, {
        origin: options.origin,
        params: { actor: "alice" },
        input: { handle: "bob" },
      });

      expectTypeOf<Effect.Services<typeof call>>().toEqualTypeOf<
        ActorPrefix | DisplayPrefix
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
        const client = yield* XrpcClient;

        const query = client.query(
          { ...profile, output: XrpcBody.json(Schema.Struct({ handle })) },
          options,
        );

        expectTypeOf(query).toEqualTypeOf<
          Effect.Effect<
            { readonly handle: string },
            XrpcError<never>,
            DisplayPrefix | Scope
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
        const client = yield* XrpcClient;
        const { origin } = options;

        const named = Xrpc.query("com.example.profile.name", {
          output: XrpcBody.json(scopedHandle(vi.fn())),
        });

        const empty = Xrpc.query(named.nsid, {});

        const photo = Xrpc.query("com.example.profile.photo", {
          output: XrpcBody.bytes("image/png"),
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
        >().toEqualTypeOf<XrpcBody.ByteBody<XrpcResponseError> | NoBody>();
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
    output: XrpcBody.json(Schema.String),
  });

  const choose = (
    client: typeof XrpcClient.Service,
    endpoint: typeof named | typeof profile,
  ) => {
    return client.query(endpoint, {
      origin: "https://example.test",
      // @ts-expect-error -- A runtime choice must accept these parameters on both branches.
      params: { name: "bob" },
    });
  };

  expectTypeOf(choose).toBeFunction();
});
