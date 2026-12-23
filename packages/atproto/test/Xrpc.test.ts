// https://atproto.com/specs/xrpc and https://atproto.com/specs/event-stream
import { web } from "./support/http.js";
import { Effect, Equal, Layer, Schema } from "effect";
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

  const client = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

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
