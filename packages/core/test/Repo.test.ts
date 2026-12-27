// https://atproto.com/specs/repository and the com.atproto.repo Lexicons in ../lexicons.
import {
  Array as Arr,
  Context,
  Effect,
  Equal,
  Layer,
  Record as Rec,
  Schema,
  SchemaGetter,
  Stream,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { assert, expect, expectTypeOf, it, vi } from "vitest";
import {
  AtUri,
  Lexicon,
  Repo,
  Syntax,
  Xrpc,
  XrpcClient,
  XrpcServer,
} from "../src/index.js";
import { check, extension, fixtureValue } from "./support/properties.js";
import { scriptedHttp, type Fetch, respond, web } from "./support/http.js";

const isUrl = Schema.is(Schema.instanceOf(URL));

const layer = XrpcClient.Client.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

const origin = "https://pds.example.com";
const repo = "did:plc:z72i7hdynmk6r22z27h6tvur";
const collection = "com.example.counter";
const rkey = "pre:fix";
const uri = `at://${repo}/${collection}/${rkey}`;

const cid = Syntax.Cid.make(
  "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu",
);

const record = Schema.Struct({
  $type: Schema.Literal(collection),
  count: Schema.FiniteFromString,
});

const value = { $type: collection, count: "42" };

const readJsonBody = Effect.fnUntraced(function* (body: RequestInit["body"]) {
  if (!Schema.is(Schema.Uint8Array)(body))
    assert.fail("Expected a JSON request body");

  return yield* Schema.decodeEffect(Schema.fromJsonString(Schema.JsonObject))(
    new TextDecoder().decode(body),
  );
});

const run = <A, E>(
  program: Effect.Effect<A, E, XrpcClient.Client>,
  request: Fetch,
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provideService(FetchHttpClient.Fetch, request),
      Effect.provide(layer),
    ),
  );

// ../lexicons/com.atproto.repo.describeRepo.json
it("describes a repository by DID or handle and preserves the provider's handle status", () => {
  const handle = "alice.example.com";

  const description = {
    did: repo,
    handle,
    didDoc: {
      id: repo,
      alsoKnownAs: ["at://bob.example.com"],
      extension: { version: 1 },
    },
    collections: [collection],
    handleIsCorrect: false,
  };

  const http = scriptedHttp(
    Response.json(description),
    Response.json(description),
    Response.json({ ...description, collections: ["bad nsid"] }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const describe = (identifier: typeof repo | typeof handle) =>
        xrpc.query(Repo.describeRepo, { origin, params: { repo: identifier } });

      yield* Effect.forEach(
        [repo, handle] as const,
        (identifier) =>
          Effect.gen(function* () {
            const result = yield* describe(identifier);
            expect(result).toEqual(description);
            expect(http.requests.at(-1)).toMatchObject({
              url: `${origin}/xrpc/com.atproto.repo.describeRepo?repo=${encodeURIComponent(identifier)}`,
              method: "GET",
            });
          }),
        { discard: true },
      );

      const malformed = yield* Effect.flip(describe(repo));
      expect(malformed._tag).toBe("XrpcResponseError");
    }).pipe(Effect.provide(http.client)),
  );
});

it("reads a record at a CID and decodes its value with the supplied schema", () => {
  const request = vi
    .fn<Fetch>()
    .mockResolvedValue(Response.json({ uri, value }));

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const result = yield* xrpc.query(Repo.getRecord(record), {
        origin,
        params: { repo, collection, rkey, cid },
      });

      expect(result).toEqual({ uri, value: { $type: collection, count: 42 } });

      const [call] = request.mock.calls;

      const url = call?.[0];

      if (!isUrl(url)) assert.fail("Expected a request URL.");

      expect(url.origin).toBe(origin);
      expect(url.pathname).toBe("/xrpc/com.atproto.repo.getRecord");
      expect(url.searchParams.size).toBe(4);
      expect(Rec.fromEntries(url.searchParams)).toEqual({
        repo,
        collection,
        rkey,
        cid,
      });
      expect(call?.[1]?.method).toBe("GET");
    }),
    request,
  );
});

// https://atproto.com/specs/xrpc#cursors-and-pagination
it("passes an opaque cursor unchanged and applies the default page size", () => {
  const request = vi.fn<Fetch>().mockImplementation((input) => {
    const url = new URL(new Request(input).url);
    expect(url.origin).toBe(origin);
    expect(url.pathname).toBe("/xrpc/com.atproto.repo.listRecords");

    const cursor = url.searchParams.get("cursor");

    const firstPage = cursor === null;
    expect(url.searchParams.size).toBe(firstPage ? 3 : 4);
    expect(Rec.fromEntries(url.searchParams)).toEqual(
      firstPage
        ? { repo, collection, limit: "50" }
        : { repo, collection, limit: "5", cursor: "next/+" },
    );

    return respond(
      Response.json(
        firstPage
          ? { cursor: "next/+", records: [{ uri, cid, value }] }
          : { records: [] },
      ),
    );
  });

  const endpoint = Repo.listRecords(record);

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const first = yield* xrpc.query(endpoint, {
        origin,
        params: { repo, collection },
      });

      expect(first).toEqual({
        cursor: "next/+",
        records: [{ uri, cid, value: { $type: collection, count: 42 } }],
      });

      if (first.cursor === undefined) assert.fail("Expected a cursor");

      const last = yield* xrpc.query(endpoint, {
        origin,
        params: { repo, collection, limit: 5, cursor: first.cursor },
      });

      expect(last.records).toEqual([]);
      expect(request).toHaveBeenCalledTimes(2);
    }),
    request,
  );
});

it("rejects out-of-range page sizes before dispatch", () => {
  const request = vi.fn<Fetch>();

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const invalid = yield* Effect.flip(
        xrpc.query(Repo.listRecords(record), {
          origin,
          params: { repo, collection, limit: 101 },
        }),
      );

      expect(invalid._tag).toBe("XrpcRequestError");
      expect(request).not.toHaveBeenCalled();
    }),
    request,
  );
});

it("fetches collection pages on demand and continues through empty pages", () => {
  const first = { uri, cid, value };
  const second = { uri: `at://${repo}/${collection}/second`, cid, value };

  const request = vi.fn<Fetch>().mockImplementation((input) => {
    const cursor = new URL(new Request(input).url).searchParams.get("cursor");

    if (cursor === null)
      return respond(Response.json({ records: [first], cursor: "empty/+" }));

    if (cursor === "empty/+")
      return respond(Response.json({ records: [], cursor: "next" }));

    return respond(Response.json({ records: [second] }));
  });

  const records = Repo.streamRecords(Repo.listRecords(record), {
    origin,
    params: { repo, collection, limit: 1, reverse: true },
  });

  return run(
    Effect.gen(function* () {
      const preview = yield* records.pipe(Stream.take(1), Stream.runCollect);

      const decoded = { $type: collection, count: 42 };

      expect(preview).toEqual([{ ...first, value: decoded }]);
      expect(request).toHaveBeenCalledTimes(1);
      expect(yield* Stream.runCollect(records)).toEqual([
        { ...first, value: decoded },
        { ...second, value: decoded },
      ]);

      const cursors = Arr.map(request.mock.calls, ([url]) => {
        assert.instanceOf(url, URL);

        const params = url.searchParams;

        expect(params.get("repo")).toBe(repo);
        expect(params.get("collection")).toBe(collection);
        expect(params.get("limit")).toBe("1");
        expect(params.get("reverse")).toBe("true");

        return params.get("cursor");
      });

      expect(cursors).toEqual([null, null, "empty/+", "next"]);
    }),
    request,
  );
});

it("continues when the response cursor fits a narrower parameter schema", () => {
  const list = Repo.listRecords(record);
  const cursor = Schema.optionalKey(Schema.Literal("next"));

  const pages = Repo.streamRecords(
    {
      ...list,
      params: list.params.mapFields((fields) => ({ ...fields, cursor })),
      output: Xrpc.json(
        list.output.schema.mapFields((fields) => ({ ...fields, cursor })),
      ),
    },
    { origin, params: { repo, collection } },
  );

  const request = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(Response.json({ records: [], cursor: "next" }))
    .mockResolvedValueOnce(Response.json({ records: [{ uri, cid, value }] }));

  return run(
    Effect.gen(function* () {
      const items = yield* Stream.runCollect(pages);
      expect(items[0]?.value.count).toBe(42);
      expect(request).toHaveBeenCalledTimes(2);
    }),
    request,
  );
});

it("fails a cursor cycle even when the repeated cursor is the starting cursor", () => {
  const request = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(Response.json({ records: [], cursor: "next" }))
    .mockResolvedValueOnce(Response.json({ records: [], cursor: "resume" }));

  return run(
    Effect.gen(function* () {
      const error = yield* Repo.streamRecords(Repo.listRecords(record), {
        origin,
        params: { repo, collection, cursor: "resume" },
      }).pipe(Stream.runCollect, Effect.flip);

      expect(error).toBeInstanceOf(Repo.RepeatedCursor);
      expect(error).toHaveProperty("cursor", "resume");
      expect(request).toHaveBeenCalledTimes(2);
    }),
    request,
  );
});

it("decodes the external commit schema and keeps new validation statuses open", () => {
  const commit = { cid, rev: "3jzfcijpj2z2a" };

  const request = vi
    .fn<Fetch>()
    .mockResolvedValue(
      Response.json({ uri, cid, commit, validationStatus: "future-status" }),
    );

  const endpoint = Repo.createRecord(record);

  expectTypeOf(endpoint.errors).toEqualTypeOf<readonly ["InvalidSwap"]>();

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const result = yield* xrpc.procedure(endpoint, {
        origin,
        input: { repo, collection, record: { $type: collection, count: 42 } },
      });

      expect(result).toEqual({
        uri,
        cid,
        commit,
        validationStatus: "future-status",
      });
    }),
    request,
  );
});

it("rejects a record whose encoded shape omits its type", () => {
  const request = vi.fn<Fetch>();
  const endpoint = Repo.createRecord(Schema.Struct({ count: Schema.Int }));

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const error = yield* Effect.flip(
        xrpc.procedure(endpoint, {
          origin,
          input: { repo, collection, record: { count: 42 } },
        }),
      );

      expect(error._tag).toBe("XrpcRequestError");
      expect(request).not.toHaveBeenCalled();
    }),
    request,
  );
});

it("encodes a nullable record precondition for put", () => {
  const request = vi.fn<Fetch>().mockResolvedValue(Response.json({ uri, cid }));

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;
      const input = { repo, collection, rkey } as const;

      const result = yield* xrpc.procedure(Repo.putRecord(record), {
        origin,
        input: {
          ...input,
          swapRecord: null,
          record: { $type: collection, count: 42 },
        },
      });

      expect(result).toEqual({ uri, cid });
      expect(yield* readJsonBody(request.mock.calls[0]?.[1]?.body)).toEqual({
        ...input,
        record: value,
        swapRecord: null,
      });
    }),
    request,
  );
});

it("accepts an absent commit in the delete response", () => {
  const request = vi.fn<Fetch>().mockResolvedValue(Response.json({}));

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;
      const input = { repo, collection, rkey } as const;

      const deleted = yield* xrpc.procedure(Repo.deleteRecord, {
        origin,
        input: { ...input, swapRecord: cid },
      });

      expect(deleted).toEqual({});
      expect(request.mock.calls[0]?.[0]).toHaveProperty(
        "pathname",
        "/xrpc/com.atproto.repo.deleteRecord",
      );
    }),
    request,
  );
});

it("encodes the record on create and reports InvalidSwap as a declared error", () => {
  const request = vi
    .fn<Fetch>()
    .mockResolvedValue(
      Response.json({ error: "InvalidSwap" }, { status: 400 }),
    );

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const error = yield* Effect.flip(
        xrpc.procedure(Repo.createRecord(record), {
          origin,
          input: {
            repo,
            collection,
            rkey,
            swapCommit: cid,
            record: { $type: collection, count: 42 },
          },
        }),
      );

      const [call] = request.mock.calls;
      const data = yield* readJsonBody(call?.[1]?.body);

      expect(call?.[0]).toHaveProperty(
        "href",
        `${origin}/xrpc/com.atproto.repo.createRecord`,
      );
      expect(call?.[1]?.method).toBe("POST");
      expect(data).toEqual({
        repo,
        collection,
        record: value,
        rkey,
        swapCommit: cid,
      });
      expect(error._tag).toBe("XrpcRemoteError");
      expect(error).toHaveProperty("reason._tag", "Declared");
      expect(error).toHaveProperty("reason.code", "InvalidSwap");
    }),
    request,
  );
});

// Closed unions in lexicons/com.atproto.repo.applyWrites.json.
it("enforces the generated closed unions in batch requests and responses", () => {
  const request = Schema.decodeUnknownResult(Repo.applyWrites.input.schema);
  const response = Schema.decodeUnknownResult(Repo.applyWrites.output.schema);
  const handle = "user.example.com";
  const nsid = "com.example.entry";

  const remove = {
    $type: "com.atproto.repo.applyWrites#delete",
    collection: nsid,
    rkey: "item",
  };

  const create = {
    $type: "com.atproto.repo.applyWrites#create",
    collection: nsid,
    value: { $type: nsid },
  };

  expect(request({ repo: handle, writes: [create, remove] })._tag).toBe(
    "Success",
  );
  expect(
    request({
      repo: handle,
      writes: [{ ...remove, $type: "com.example.future" }],
    })._tag,
  ).toBe("Failure");
  expect(
    request({ repo: handle, writes: [{ ...remove, rkey: ".." }] })._tag,
  ).toBe("Failure");
  expect(
    response({
      results: [{ $type: "com.atproto.repo.applyWrites#deleteResult" }],
    })._tag,
  ).toBe("Success");
  expect(
    response({
      results: [{ $type: "com.atproto.repo.applyWrites#createResult" }],
    })._tag,
  ).toBe("Failure");
  expect(response({ results: [{ $type: "com.example.future" }] })._tag).toBe(
    "Failure",
  );
});

// https://atproto.com/specs/lexicon — preserve extensions during record edits.
const profile = Lexicon.collection("com.example.profile", {
  key: Schema.Literal("self"),
  fields: { count: Schema.FiniteFromString },
});

const endpoints = Repo.endpoints(profile);
const target = { repo, collection: profile.nsid, rkey: "self" } as const;
const profileUri = AtUri.Record.make(`at://${repo}/${profile.nsid}/self`);

const profileValue = {
  $type: profile.nsid,
  count: "23",
  future: { color: "red" },
};

it("keeps the collection key and record schema when paginating a bound query", () => {
  const request = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(
      Response.json({
        cursor: "next",
        records: [{ uri: profileUri, cid, value: profileValue }],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        records: [{ uri: profileUri + "2", cid, value: profileValue }],
      }),
    );

  const records = Repo.streamRecords(endpoints.listRecords, {
    origin,
    params: { repo, collection: profile.nsid },
  });

  expectTypeOf<
    Stream.Success<typeof records>["value"]["count"]
  >().toEqualTypeOf<number>();

  const wrong = Repo.streamRecords(endpoints.listRecords, {
    origin,
    // @ts-expect-error -- A bound list query only accepts the chosen collection.
    params: { repo, collection },
  });

  return run(
    Effect.gen(function* () {
      const mismatch = yield* wrong.pipe(Stream.runCollect, Effect.flip);
      expect(mismatch._tag).toBe("XrpcRequestError");
      expect(request).not.toHaveBeenCalled();

      const error = yield* records.pipe(Stream.runCollect, Effect.flip);

      expect(error).toMatchObject({
        _tag: "XrpcResponseError",
        reason: "schema",
      });
      expect(request).toHaveBeenCalledTimes(2);
    }),
    request,
  );
});

it("requires only parameter encoding and record decoding services when paginating", () => {
  class Prefix extends Context.Service<Prefix, string>()("test/Prefix") {}

  class CollectionName extends Context.Service<CollectionName, string>()(
    "test/CollectionName",
  ) {}

  class ServerOnly extends Context.Service<ServerOnly, string>()(
    "test/ServerOnly",
  ) {}

  const names = Lexicon.collection(collection, {
    key: "any",
    record: Schema.Struct({
      $type: Schema.Literal(collection),
      name: Schema.String.pipe(
        Schema.decode({
          decode: SchemaGetter.transformEffect((name) =>
            Effect.map(Prefix, (prefix) => prefix + name),
          ),
          encode: SchemaGetter.transformEffect((name) =>
            Effect.as(ServerOnly, name),
          ),
        }),
      ),
    }),
  });

  const { listRecords, createRecord } = Repo.endpoints(names);

  expectTypeOf<
    typeof createRecord.input.schema.EncodingServices
  >().toEqualTypeOf<ServerOnly>();

  const records = Repo.streamRecords(
    {
      ...listRecords,
      params: listRecords.params.mapFields((fields) => ({
        ...fields,
        collection: Syntax.Nsid.pipe(
          Schema.decode({
            decode: SchemaGetter.transformEffect((name) =>
              Effect.as(ServerOnly, name),
            ),
            encode: SchemaGetter.transformEffect(() => CollectionName),
          }),
        ),
      })),
      errors: ["InvalidRequest"] as const,
    },
    { origin, params: { repo, collection } },
  );

  expectTypeOf<Stream.Services<typeof records>>().toEqualTypeOf<
    XrpcClient.Client | Prefix | CollectionName
  >();
  expectTypeOf<Stream.Error<typeof records>>().toEqualTypeOf<
    XrpcClient.UnaryError<"InvalidRequest"> | Repo.RepeatedCursor
  >();

  const request = vi.fn<Fetch>().mockResolvedValue(
    Response.json({
      records: [{ uri, cid, value: { $type: collection, name: "alice" } }],
    }),
  );

  return run(
    Effect.gen(function* () {
      const page = yield* records.pipe(
        Stream.runCollect,
        Effect.provideService(Prefix, "@"),
        Effect.provideService(CollectionName, "com.example.override"),
      );

      expect(page[0]?.value.name).toBe("@alice");
      expect(request.mock.calls[0]?.[0]).toHaveProperty(
        "search",
        expect.stringContaining("collection=com.example.override"),
      );
    }),
    request,
  );
});

it("preserves extensions and transforms known fields across a collection read and edit", () => {
  const { getRecord, putRecord } = endpoints;
  const group = XrpcServer.group("profiles", getRecord, putRecord);

  const edit = Effect.fnUntraced(function* (future: typeof extension.Type) {
    const original = { $type: profile.nsid, count: 23, future } as const;

    const routes = XrpcServer.layer(group, (builder) =>
      builder
        .handle(
          getRecord,
          () => Effect.succeed({ uri: profileUri, value: original }),
          {
            errorStatus: { RecordNotFound: 404 },
          },
        )
        .handle(putRecord, () => Effect.succeed({ uri: profileUri, cid }), {
          errorStatus: { InvalidSwap: 409 },
        }),
    ).pipe(Layer.provide(HttpServer.layerServices));

    const app = yield* Effect.acquireRelease(
      Effect.sync(() => HttpRouter.toWebHandler(routes)),
      (handler) => web(() => handler.dispose()).pipe(Effect.orDie),
    );

    const xrpc = yield* XrpcClient.Client;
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
      result.uri === profileUri &&
      Equal.equals(found.value, original) &&
      Equal.equals(sent, {
        ...target,
        record: { ...original, count: "24" },
        swapRecord: cid,
      })
    );
  }, Effect.scoped);

  return check(extension, edit, 30).pipe(
    Effect.provide(layer),
    Effect.runPromise,
  );
});

it("uses a custom collection's record codec and optional creation key", () => {
  const counters = Repo.endpoints(
    Lexicon.collection(collection, { key: "any", record }),
  );

  const input = counters.createRecord.input.schema;

  const decoded = fixtureValue(
    Schema.decodeResult(input)({ repo, collection, record: value }),
  );

  expectTypeOf(decoded.record).toEqualTypeOf<typeof record.Type>();
  expect(decoded.record).toEqual({ $type: collection, count: 42 });
});

it("checks the wire discriminator on reads and writes around a custom codec", () => {
  const other = "com.example.other";

  const custom = Lexicon.collection(collection, {
    key: Schema.String,
    record: Schema.Struct({
      $type: Schema.Literal(other).transform(collection),
    }),
  });

  const bound = Repo.endpoints(custom);
  expect(
    Schema.decodeResult(bound.getRecord.output.schema)({
      uri,
      value: { $type: other },
    })._tag,
  ).toBe("Failure");
  expect(
    Schema.encodeResult(bound.putRecord.input.schema)({
      repo,
      collection,
      rkey,
      record: { $type: collection },
    })._tag,
  ).toBe("Failure");
  expect(
    Schema.decodeResult(bound.deleteRecord.input.schema)({
      repo,
      collection,
      rkey: "..",
    })._tag,
  ).toBe("Failure");
});

it("binds only complete collection definitions", () => {
  const weakened = { ...profile, createKey: Schema.String };

  expectTypeOf(weakened).not.toExtend<Lexicon.CollectionDefinition>();
  expect(Lexicon.isCollection(weakened)).toBe(false);
  expect(Lexicon.isCollection(profile)).toBe(true);

  const mixed = (id: typeof profile.nsid | typeof collection) =>
    // @ts-expect-error -- Narrow the NSID before binding a record.
    Lexicon.collection(id, { key: "any", fields: {} });

  expect(mixed(collection).nsid).toBe(collection);

  const conditional = (flag: boolean) => {
    const key = flag ? "any" : Schema.Literal("self");
    const definition = Lexicon.collection(collection, { key, fields: {} });

    // @ts-expect-error -- Choose one key rule before binding endpoints.
    return Repo.endpoints(definition);
  };

  expectTypeOf(conditional).toBeFunction();
});

it("binds the collection, discriminator and key on reads and writes", () => {
  type Input = typeof endpoints.putRecord.input.schema.Type;

  expectTypeOf<Input["rkey"]>().toEqualTypeOf<"self">();
  expectTypeOf<Input["collection"]>().toEqualTypeOf<"com.example.profile">();
  const write = { ...target, record: profileValue };

  for (const schema of [
    endpoints.createRecord.input.schema,
    endpoints.putRecord.input.schema,
  ]) {
    const parse = Schema.decodeUnknownResult(schema);
    expect(parse(write)._tag).toBe("Success");
    expect(parse({ ...write, rkey: "other" })._tag).toBe("Failure");
    expect(parse({ ...write, rkey: undefined })._tag).toBe("Failure");
    expect(parse({ ...write, collection: "com.example.other" })._tag).toBe(
      "Failure",
    );
    expect(
      parse({
        ...write,
        record: { ...profileValue, $type: "com.example.other" },
      })._tag,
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
  expect(read({ uri: profileUri + "2", value: profileValue })._tag).toBe(
    "Failure",
  );

  const page = Schema.decodeUnknownResult(endpoints.listRecords.output.schema);

  expect(
    page({
      records: [
        {
          uri: `at://${repo}/com.example.other/self`,
          value: profileValue,
          cid,
        },
      ],
    })._tag,
  ).toBe("Failure");
});

it("guards the decoded response URI syntax and collection synchronously", () => {
  const isResponse = Schema.is(endpoints.getRecord.output.schema);
  const decoded = { ...profileValue, count: 23 };

  expect(isResponse({ uri: profileUri, value: decoded })).toBe(true);
  expect(isResponse({ uri: "invalid", value: decoded })).toBe(false);
  expect(isResponse({ uri: profileUri + "2", value: decoded })).toBe(false);
  expect(
    isResponse({
      uri: `at://${repo}/com.example.other/self`,
      value: decoded,
    }),
  ).toBe(false);
});

it("rejects a bad TID before dispatching an authenticated create", () => {
  const request = vi.fn<Fetch>();

  const posts = Lexicon.collection("com.example.post", {
    key: "tid",
    fields: { text: Schema.String },
  });

  const { createRecord } = Repo.endpoints(posts);

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const failure = yield* Effect.flip(
        xrpc.procedure(createRecord, {
          origin,
          input: {
            repo,
            collection: posts.nsid,
            // @ts-expect-error -- A JavaScript caller can still supply an invalid TID.
            rkey: "self",
            record: { $type: posts.nsid, text: "test" },
          },
        }),
      );

      expect(failure._tag).toBe("XrpcRequestError");
      expect(request).not.toHaveBeenCalled();
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, request),
      Effect.provide(layer),
    ),
  );
});

const defineRepo = <
  Key extends Parameters<typeof Lexicon.collection>[1]["key"],
>(
  key: Key,
) => Repo.endpoints(Lexicon.collection(profile.nsid, { key, fields: {} }));

it("requires explicit keys for schema rules and permits generation for tid and any", () => {
  const request = vi.fn<Fetch>();

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const input = {
        repo,
        collection: profile.nsid,
        record: { ...profileValue, count: 23 },
      } as const;

      const failure = yield* Effect.flip(
        // @ts-expect-error -- A singleton collection always requires an explicit key.
        xrpc.procedure(endpoints.createRecord, { origin, input }),
      );

      expect(failure._tag).toBe("XrpcRequestError");
      expect(request).not.toHaveBeenCalled();
      const nsid = defineRepo(Syntax.Nsid).createRecord.input.schema;

      const custom = defineRepo(
        Schema.String.check(Schema.isPattern(/^custom-/)),
      ).createRecord.input.schema;

      expectTypeOf<typeof input>().not.toExtend<typeof nsid.Type>();
      expectTypeOf<typeof input>().not.toExtend<typeof custom.Type>();
      expect(Schema.is(nsid)(input)).toBe(false);
      expect(Schema.is(custom)(input)).toBe(false);
      expect(Schema.is(custom)({ ...input, rkey: "custom-key" })).toBe(true);

      yield* Effect.forEach(
        ["tid", "any"] as const,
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
      Effect.provideService(FetchHttpClient.Fetch, request),
      Effect.provide(layer),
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

  const { getRecord } = Repo.endpoints(
    Lexicon.collection(profile.nsid, { key, fields: {} }),
  );

  const request = vi
    .fn<Fetch>()
    .mockResolvedValueOnce(
      Response.json({ uri: profileUri, value: profileValue }),
    )
    .mockResolvedValueOnce(
      Response.json({ uri: profileUri + "2", value: profileValue }),
    );

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;
      const query = xrpc.query(getRecord, { origin, params: target });
      expect((yield* query).uri).toBe(profileUri);
      expect((yield* Effect.flip(query))._tag).toBe("XrpcResponseError");
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, request),
      Effect.provide(layer),
    ),
  );
});

it("checks record addresses on both batch receipt variants and preserves extensions", () => {
  const schema = Repo.applyWrites.output.schema;

  for (const $type of [
    "com.atproto.repo.applyWrites#createResult",
    "com.atproto.repo.applyWrites#updateResult",
  ] as const) {
    const entry = { $type, uri, cid, future: true };
    const input = { results: [entry] };
    const result = fixtureValue(Schema.decodeResult(schema)(input));
    const item = result.results?.[0];
    assert(item && item.$type !== "com.atproto.repo.applyWrites#deleteResult");
    expectTypeOf(item.uri).toEqualTypeOf<AtUri.Record>();
    expect(fixtureValue(Schema.encodeResult(schema)(result))).toEqual(input);

    for (const short of ["at://" + repo, "at://" + repo + "/" + collection]) {
      const invalid = { results: [{ ...entry, uri: short }] };
      expect(Schema.decodeResult(schema)(invalid)._tag).toBe("Failure");
      expect(Schema.encodeUnknownResult(schema)(invalid)._tag).toBe("Failure");
    }
  }
});

it("requires record fields in both directions for bound and standalone operations", () => {
  const note = Schema.Struct({ $type: Schema.Literal(collection) });
  const optional = Schema.optionalKey(note);

  const defaulted = note.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({ $type: collection })),
  );

  for (const codec of [optional, defaulted]) {
    expect(() =>
      // @ts-expect-error -- The wire record must be required.
      Lexicon.collection(collection, { key: "any", record: codec }),
    ).toThrow("A custom record must be required.");

    for (const define of [
      Repo.getRecord,
      Repo.listRecords,
      Repo.createRecord,
      Repo.putRecord,
    ]) {
      // @ts-expect-error -- Optional and defaulted properties cannot supply a required record.
      expect(() => define(codec)).toThrow("A custom record must be required.");
    }
  }
});
