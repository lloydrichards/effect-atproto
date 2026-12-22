import { type Fetch, web } from "./support/http.js";
import { Effect, Equal, Layer, Schema, SchemaGetter } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { expect, expectTypeOf, it, vi } from "vitest";
import {
  Collection,
  Repo,
  Syntax,
  Tid,
  XrpcClient,
  XrpcGroup,
  XrpcServer,
} from "../src/index.js";

import { check, extension } from "./support/properties.js";

// https://atproto.com/specs/lexicon — preserve extensions during record edits.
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

it("preserves extensions and transforms known fields across a collection read and edit", () => {
  const { getRecord, putRecord } = endpoints;
  const group = XrpcGroup.make("profiles", getRecord, putRecord);
  const client = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));

  const edit = Effect.fnUntraced(
    function* (future: typeof extension.Type) {
      const original = { $type: profile.nsid, count: 23, future } as const;

      const handlers = XrpcServer.handlers(group, (builder) =>
        builder
          .handle(getRecord, () => Effect.succeed({ uri, value: original }), {
            errorStatus: { RecordNotFound: 404 },
          })
          .handle(putRecord, () => Effect.succeed({ uri, cid }), {
            errorStatus: { InvalidSwap: 409 },
          }),
      );

      const routes = XrpcServer.layer(group).pipe(
        Layer.provide([handlers, HttpServer.layerServices]),
      );

      const app = yield* Effect.acquireRelease(
        Effect.sync(() => HttpRouter.toWebHandler(routes)),
        (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
      );

      const xrpc = yield* XrpcClient;
      const writes: Array<Request> = [];

      const transport: Fetch = (url, init) => {
        const request = new Request(url, init);

        if (request.method === "POST") writes.push(request.clone());

        return app.handler(request);
      };

      const found = yield* xrpc
        .query(getRecord, { origin, params: target })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, transport));

      expectTypeOf(found.value.$type).toEqualTypeOf<"com.example.profile">();
      expectTypeOf(found.value.count).toEqualTypeOf<number>();

      const result = yield* xrpc
        .procedure(putRecord, {
          origin,
          input: {
            ...target,
            record: { ...found.value, count: found.value.count + 1 },
            swapRecord: cid,
          },
        })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, transport));

      const [write] = writes;

      if (!write) return false;
      const sent: unknown = yield* web(() => write.json());

      return (
        result.uri === uri &&
        Equal.equals(found.value, original) &&
        Equal.equals(sent, {
          ...target,
          record: { ...original, count: "24" },
          swapRecord: cid,
        })
      );
    },
    Effect.scoped,
    Effect.provide(client),
  );

  return check(extension, edit, 30);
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

const define = (key: Schema.Codec<string>) =>
  Collection.make("com.example.entry", { key, fields: {} });

it("validates collection definitions and enforces record key syntax alongside the key rule", () => {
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
  const request = vi.fn<Fetch>();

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

const defineRepo = (key: Schema.Codec<string>) =>
  Repo.collection(Collection.make(profile.nsid, { key, fields: {} }));

it("requires explicit singleton and NSID keys before dispatch but allows generated TIDs", () => {
  const request = vi.fn<Fetch>();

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
        Schema.is(defineRepo(Syntax.Nsid).createRecord.input.schema)(input),
      ).toBe(false);

      yield* Effect.forEach(
        [Tid.Tid, Syntax.RecordKey],
        (rule) => {
          request.mockResolvedValueOnce(
            Response.json({
              uri: `at://${repo}/${profile.nsid}/3jui7kd2z2y2e`,
              cid,
            }),
          );

          return xrpc.procedure(defineRepo(rule).createRecord, {
            origin,
            input,
          });
        },
        { discard: true },
      );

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
    .fn<Fetch>()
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
