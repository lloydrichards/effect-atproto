// https://atproto.com/specs/xrpc and https://atproto.com/specs/event-stream
import { web, withXrpcClient } from "./support/http.js";
import {
  Effect,
  Equal,
  Layer,
  Schema,
  SchemaGetter,
  type Stream,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { expect, expectTypeOf, it } from "vitest";
import { Xrpc, XrpcClient, XrpcServer } from "../src/index.js";
import { check, text } from "./support/properties.js";

const nsid = "com.example.profile.read";
const actor = Schema.Struct({ actor: Schema.String });

it("rejects descriptor identities and fields the operation cannot send", () => {
  const original = Xrpc.query(nsid, { params: actor });
  const message = { "#ready": Schema.Struct({}) };
  const input = Xrpc.json(Schema.String);
  const unsupported = { message, input };

  expect(() =>
    // @ts-expect-error -- A copied identity would conflict with the new NSID.
    Xrpc.query("com.example.profile.other", { ...original }),
  ).toThrow(expect.objectContaining({ name: "TypeError" }));
  expect(() =>
    // @ts-expect-error -- A procedure's tag comes from its constructor.
    Xrpc.procedure(nsid, { ...original, input }),
  ).toThrow(expect.objectContaining({ name: "TypeError" }));
  expect(() =>
    // @ts-expect-error -- A subscription cannot send a request body.
    Xrpc.subscription(nsid, unsupported),
  ).toThrow(expect.objectContaining({ name: "TypeError" }));
  expect(() =>
    // @ts-expect-error -- A misspelled output must not turn a JSON query into a void one.
    Xrpc.query(nsid, { params: actor, ouptut: input }),
  ).toThrow(expect.objectContaining({ name: "TypeError" }));
});

it("keeps literal error names when multiple queries reuse options", () => {
  const shared = {
    params: actor,
    errors: ["NotFound"],
  } as const satisfies Xrpc.QueryOptions;

  const first = Xrpc.query(nsid, shared);
  const second = Xrpc.query("com.example.profile.other", shared);

  expectTypeOf(first.errors).toEqualTypeOf<readonly ["NotFound"]>();
  expectTypeOf(second.nsid).toEqualTypeOf<"com.example.profile.other">();
});

it("rejects malformed subscription fragments at definition time", () => {
  for (const tag of ["#", "#two words", "#two#tags"]) {
    expect(() =>
      Xrpc.subscription(nsid, { message: { [tag]: Schema.Struct({}) } }),
    ).toThrow(expect.objectContaining({ name: "TypeError" }));
  }
});

it("requires one message map per subscription", () => {
  const info = { "#info": Schema.Struct({ name: Schema.String }) };
  const ready = { "#ready": Schema.Struct({}) };

  const ambiguous = (flag: boolean) =>
    // @ts-expect-error -- The message map must be known when declaring the subscription.
    Xrpc.subscription(nsid, { message: flag ? info : ready });

  expectTypeOf(ambiguous).toBeFunction();
});

it("rejects runtime choices inside JSON, byte and message descriptors", () => {
  const id = Schema.Struct({ id: Schema.Int });

  const ambiguous = (flag: boolean) => {
    const json = Xrpc.json(flag ? Schema.String : Schema.Int);
    const bytes = Xrpc.bytes(flag ? "image/png" : "image/*");
    const event = flag ? actor : id;

    // @ts-expect-error -- A handler cannot choose which schema will encode its result.
    Xrpc.query(nsid, { output: json });
    // @ts-expect-error -- A caller cannot choose which schema will encode its input.
    Xrpc.procedure(nsid, { input: json });
    // @ts-expect-error -- The wildcard needs a content type and the fixed type forbids it.
    Xrpc.procedure(nsid, { input: bytes });
    // @ts-expect-error -- A message tag must identify a single codec.
    Xrpc.subscription(nsid, { message: { "#event": event } });
  };

  expectTypeOf(ambiguous).toBeFunction();
});

const actorName = actor.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((input) => input.actor),
    encode: SchemaGetter.transform((value) => ({ actor: value })),
  }),
);

it("checks the encoded shape of subscription payloads", () => {
  const events = Xrpc.subscription(nsid, { message: { "#name": actorName } });

  type Handler = XrpcServer.Handler<typeof events>;

  expectTypeOf<Stream.Success<ReturnType<Handler>>["payload"]>().toBeString();
  expect(Schema.encodeResult(events.message["#name"])("alice")).toMatchObject({
    success: { actor: "alice" },
  });

  const bind = (schema: Schema.Top) =>
    Xrpc.subscription(nsid, { message: { "#name": schema } });

  expect(() => bind(Schema.Union([actor, actorName]))).not.toThrow();

  for (const schema of [
    Schema.String,
    Schema.Array(actor),
    Schema.flip(actorName),
    Schema.Union([actor, Schema.String]),
    Schema.Union([actor, Schema.Union([actorName, Schema.flip(actorName)])]),
  ]) {
    expect(() => bind(schema)).toThrow(
      "Expected a CBOR map for XRPC message #name.",
    );
  }
});

it("round-trips both branches of one union codec and transformed URL parameters", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const value = Xrpc.json(Schema.Union([Schema.String, Schema.Int]));

      const echo = Xrpc.procedure(nsid, {
        params: actorName,
        input: value,
        output: value,
      });

      const routes = XrpcServer.layer(
        XrpcServer.group("echo", echo),
        (builder) =>
          builder.handle(echo, ({ params, input }) => {
            expect(params).toBe("alice");

            return Effect.succeed(input);
          }),
      ).pipe(Layer.provide(HttpServer.layerServices));

      const app = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(routes)),
        (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
      );

      const client = yield* XrpcClient.Client;

      const roundTrip = (input: string | number) =>
        client
          .procedure(echo, {
            origin: "https://echo.test",
            params: "alice",
            input,
          })
          .pipe(
            Effect.provideService(FetchHttpClient.Fetch, (url, init) =>
              app.handler(new Request(url, init)),
            ),
          );

      expect(yield* roundTrip("text")).toBe("text");
      expect(yield* roundTrip(42)).toBe(42);
    }).pipe(Effect.scoped, withXrpcClient),
  ));

it("requires concrete body descriptors when reusing endpoint options", () => {
  const params = Schema.Struct({ name: Schema.String });

  const shared = {
    params,
    output: Xrpc.json(Schema.String),
  } satisfies Xrpc.QueryOptions;

  const query = Xrpc.query("com.example.profile.name", shared);

  expectTypeOf(query.output).toEqualTypeOf<Xrpc.Json<typeof Schema.String>>();

  const ambiguous = (
    input: Pick<Xrpc.ProcedureOptions, "input">,
    output: Pick<Xrpc.ProcedureOptions, "output">,
  ) => {
    // @ts-expect-error -- An optional JSON or byte output cannot determine the result.
    Xrpc.query(query.nsid, output);
    // @ts-expect-error -- A POST must identify its input body kind.
    Xrpc.procedure("com.example.profile.save", input);
    // @ts-expect-error -- A POST must identify its output body kind.
    Xrpc.procedure("com.example.profile.save", output);
  };

  expectTypeOf(ambiguous).toBeFunction();
});

const optional = (options: { readonly params?: typeof actor }) => {
  // @ts-expect-error -- An optional schema could leave the handler without params.
  Xrpc.query(nsid, options);
  // @ts-expect-error -- Procedures have the same parameter contract.
  Xrpc.procedure("com.example.profile.save", options);
  // @ts-expect-error -- A subscription must also know whether it takes params.
  Xrpc.subscription("com.example.profile.events", {
    ...options,
    message: {},
  });
};

const conditional = (flag: boolean) =>
  // @ts-expect-error -- Choose between whole endpoints so arguments must fit both schemas.
  Xrpc.query(nsid, {
    params: flag ? actor : Schema.Struct({ repo: Schema.String }),
  });

it("requires a concrete parameter schema for each kind of endpoint", () => {
  expectTypeOf(optional).toBeFunction();
  expectTypeOf(conditional).toBeFunction();
});

it("round-trips repeated query keys, booleans and escaped strings through the router", () => {
  const params = Schema.Struct({
    tags: Schema.NonEmptyArray(text),
    enabled: Schema.Boolean,
    limit: Schema.Int,
    cursor: text,
  });

  const query = Xrpc.query(nsid, { params, output: Xrpc.json(params) });
  const group = XrpcServer.group("search", query);

  const routes = XrpcServer.layer(group, (builder) =>
    builder.handle(query, (request) => Effect.succeed(request.params)),
  ).pipe(Layer.provide(HttpServer.layerServices));

  const client = XrpcClient.Client.layer.pipe(
    Layer.provide(FetchHttpClient.layer),
  );

  const roundTrip = Effect.fnUntraced(function* (input: typeof params.Type) {
    const app = yield* Effect.acquireRelease(
      Effect.sync(() => HttpRouter.toWebHandler(routes)),
      (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
    );

    const xrpc = yield* XrpcClient.Client;
    const values = { ...input, tags: ["a+b &/=%", ...input.tags] as const };

    const result = yield* xrpc
      .query(query, { origin: "https://search.test", params: values })
      .pipe(
        Effect.provideService(FetchHttpClient.Fetch, (url, init) =>
          app.handler(new Request(url, init)),
        ),
      );

    return Equal.equals(values, result);
  }, Effect.scoped);

  return check(params, roundTrip, 30).pipe(
    Effect.provide(client),
    Effect.runPromise,
  );
});

// Media ranges in descriptors follow https://www.rfc-editor.org/rfc/rfc9110#section-12.5.1

it("preserves the supplied JSON codec and literal byte media range", () => {
  const json = Xrpc.json(Schema.FiniteFromString);
  expectTypeOf(json.schema).toEqualTypeOf<typeof Schema.FiniteFromString>();
  expect(Schema.decodeResult(json.schema)("42")).toMatchObject({ success: 42 });
  expectTypeOf(Xrpc.bytes("image/*").mediaType).toEqualTypeOf<"image/*">();
});

it.each(["image", "*/png", "image/*; charset", "image/png\n"])(
  "rejects an invalid media range %j at definition time",
  (pattern) => {
    expect(() => Xrpc.bytes(pattern)).toThrow(
      expect.objectContaining({ name: "TypeError" }),
    );
  },
);
