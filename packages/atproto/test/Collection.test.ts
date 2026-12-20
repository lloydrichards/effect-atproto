import { Effect, Layer, Schema, SchemaGetter } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, expectTypeOf, it, vi } from "vitest";
import { Collection, Repo, Syntax, Tid, XrpcClient } from "../src/index.js";

const profile = Collection.make("com.example.profile", {
  key: Schema.Literal("self"),
  fields: { count: Schema.FiniteFromString },
});

const endpoints = Repo.collection(profile);
const repo = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const target = { repo, collection: profile.nsid, rkey: "self" } as const;
const uri = `at://${repo}/${profile.nsid}/self`;
const origin = "https://pds.example.com";
const value = { $type: profile.nsid, count: "23", future: { color: "red" } };
const cid = "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu";

it("round trips extensions and transformed fields through a collection read and edit", () => {
  const client = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ uri, value }))
    .mockResolvedValueOnce(Response.json({ uri, cid }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

      const found = yield* xrpc.query(endpoints.getRecord, {
        origin,
        params: target,
      });

      expectTypeOf(found.value.$type).toEqualTypeOf<"com.example.profile">();
      expectTypeOf(found.value.count).toEqualTypeOf<number>();
      expect(found.value).toEqual({ ...value, count: 23 });

      const result = yield* xrpc.procedure(endpoints.putRecord, {
        origin,
        input: {
          ...target,
          record: { ...found.value, count: 24 },
          swapRecord: cid,
        },
      });

      expect(result.uri).toBe(uri);
      const body = client.mock.calls[1]?.[1]?.body;

      if (!(body instanceof Uint8Array))
        return yield* Effect.die("Expected an encoded body.");

      const sent = yield* Schema.decodeEffect(
        Schema.fromJsonString(Schema.JsonObject),
      )(new TextDecoder().decode(body));

      expect(sent).toEqual({
        ...target,
        record: { ...value, count: "24" },
        swapRecord: cid,
      });
    }).pipe(
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Effect.provideService(FetchHttpClient.Fetch, client),
    ),
  );
});

it("binds the collection, discriminator and key on reads and writes", () => {
  type Input = typeof endpoints.putRecord.input.schema.Type;

  expectTypeOf<Input["rkey"]>().toEqualTypeOf<"self">();
  expectTypeOf<Input["collection"]>().toEqualTypeOf<"com.example.profile">();
  const write = { ...target, record: value };

  for (const schema of [
    endpoints.createRecord.input.schema,
    endpoints.putRecord.input.schema,
  ]) {
    const parse = Schema.decodeUnknownResult(schema);
    expect(parse(write)._tag).toBe("Success");
    expect(parse({ ...write, rkey: "other" })._tag).toBe("Failure");
    expect(parse({ ...write, collection: "com.example.other" })._tag).toBe(
      "Failure",
    );
    expect(
      parse({ ...write, record: { ...value, $type: "com.example.other" } })
        ._tag,
    ).toBe("Failure");
  }

  expect(
    Schema.is(endpoints.deleteRecord.input.schema)({
      ...target,
      rkey: "other",
    }),
  ).toBe(false);
  expect(
    Schema.is(endpoints.getRecord.params)({ ...target, rkey: "other" }),
  ).toBe(false);
  expect(
    Schema.is(endpoints.listRecords.params)({
      repo,
      collection: "com.example.other",
      limit: 50,
    }),
  ).toBe(false);
  const read = Schema.decodeUnknownResult(endpoints.getRecord.output.schema);
  expect(read({ uri: uri + "2", value })._tag).toBe("Failure");
  const page = Schema.decodeUnknownResult(endpoints.listRecords.output.schema);
  expect(
    page({
      records: [{ uri: `at://${repo}/com.example.other/self`, value, cid }],
    })._tag,
  ).toBe("Failure");
});

it("guards the decoded response URI syntax and collection synchronously", () => {
  const isResponse = Schema.is(endpoints.getRecord.output.schema);
  const decoded = { ...value, count: 23 };

  expect(isResponse({ uri, value: decoded })).toBe(true);
  expect(isResponse({ uri: "invalid", value: decoded })).toBe(false);
  expect(
    isResponse({ uri: `at://${repo}/com.example.other/self`, value: decoded }),
  ).toBe(false);
});

it("validates collection definitions and enforces record key syntax alongside the key rule", () => {
  const define = (key: Schema.Codec<string>) =>
    Collection.make("com.example.entry", { key, fields: {} });

  expect(Schema.is(define(Tid.Tid).key)("3jui7kd2z2y2e")).toBe(true);
  expect(Schema.is(define(Tid.Tid).key)("self")).toBe(false);
  expect(Schema.is(define(Syntax.Nsid).key)("com.example.entry")).toBe(true);
  expect(Schema.is(define(Syntax.RecordKey).key)("custom:key")).toBe(true);
  expect(Schema.decodeResult(define(Schema.String).key)("..")._tag).toBe(
    "Failure",
  );
  expect(() =>
    Collection.make("invalid", { key: Syntax.RecordKey, fields: {} }),
  ).toThrow();
  expect(() =>
    Collection.make("com.example.entry", {
      key: Syntax.RecordKey,
      fields: { $type: Schema.String },
    }),
  ).toThrow();
});

it("rejects a bad TID before dispatching an authenticated create", () => {
  const request = vi.fn<typeof fetch>();

  const posts = Collection.make("com.example.post", {
    key: Tid.Tid,
    fields: { text: Schema.String },
  });

  const { createRecord } = Repo.collection(posts);

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

      const failure = yield* Effect.flip(
        xrpc.procedure(createRecord, {
          origin,
          input: {
            repo,
            collection: posts.nsid,
            rkey: "self",
            record: { $type: posts.nsid, text: "test" },
          },
        }),
      );

      expect(failure._tag).toBe("XrpcRequestError");
      expect(request).not.toHaveBeenCalled();
    }).pipe(
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Effect.provideService(FetchHttpClient.Fetch, request),
    ),
  );
});

it("requires explicit singleton and NSID keys before dispatch but allows generated TIDs", () => {
  const request = vi.fn<typeof fetch>();

  const define = (key: Schema.Codec<string>) =>
    Repo.collection(Collection.make(profile.nsid, { key, fields: {} }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

      const input = {
        repo,
        collection: profile.nsid,
        record: { ...value, count: 23 },
      } as const;

      const failure = yield* Effect.flip(
        xrpc.procedure(endpoints.createRecord, { origin, input }),
      );

      expect(failure._tag).toBe("XrpcRequestError");
      expect(request).not.toHaveBeenCalled();
      expect(
        Schema.is(define(Syntax.Nsid).createRecord.input.schema)(input),
      ).toBe(false);

      for (const rule of [Tid.Tid, Syntax.RecordKey]) {
        request.mockResolvedValueOnce(
          Response.json({
            uri: `at://${repo}/${profile.nsid}/3jui7kd2z2y2e`,
            cid,
          }),
        );
        yield* xrpc.procedure(define(rule).createRecord, { origin, input });
      }

      expect(request).toHaveBeenCalledTimes(2);
    }).pipe(
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Effect.provideService(FetchHttpClient.Fetch, request),
    ),
  );
});

it("awaits asynchronous key validation on repository response URIs", () => {
  const key = Schema.String.pipe(
    Schema.decodeTo(Schema.String.check(Schema.isPattern(/^self$/)), {
      decode: SchemaGetter.transformEffect((s: string) =>
        Effect.as(Effect.yieldNow, s),
      ),
      encode: SchemaGetter.passthrough(),
    }),
  );

  const { getRecord } = Repo.collection(
    Collection.make(profile.nsid, { key, fields: {} }),
  );

  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ uri, value }))
    .mockResolvedValueOnce(Response.json({ uri: uri + "2", value }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;
      const query = xrpc.query(getRecord, { origin, params: target });
      expect((yield* query).uri).toBe(uri);
      expect((yield* Effect.flip(query))._tag).toBe("XrpcResponseError");
    }).pipe(
      Effect.provide(
        XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      ),
      Effect.provideService(FetchHttpClient.Fetch, request),
    ),
  );
});
