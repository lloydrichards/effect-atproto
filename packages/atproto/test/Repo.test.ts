import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, expectTypeOf, it, vi } from "vitest";
import { Repo, XrpcClient } from "../src/index.js";

const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));
const origin = "https://pds.example.com";
const repo = "did:plc:z72i7hdynmk6r22z27h6tvur";
const collection = "com.example.counter";
const rkey = "pre:fix";
const uri = `at://${repo}/${collection}/${rkey}`;
const cid = "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu";

const record = Schema.Struct({
  $type: Schema.Literal(collection),
  count: Schema.FiniteFromString,
});

const value = { $type: collection, count: "42" };

const run = <A, E>(
  program: Effect.Effect<A, E, XrpcClient>,
  request: typeof fetch,
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(layer),
      Effect.provideService(FetchHttpClient.Fetch, request),
    ),
  );

it("reads a record at a CID and decodes its value with the supplied schema", () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ uri, value }));

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

      const result = yield* xrpc.query(Repo.getRecord(record), {
        origin,
        params: { repo, collection, rkey, cid },
      });

      expect(result).toEqual({ uri, value: { $type: collection, count: 42 } });

      const [call] = request.mock.calls;

      expect(call?.[0]).toHaveProperty(
        "href",
        `${origin}/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(repo)}&collection=${collection}&rkey=pre%3Afix&cid=${cid}`,
      );
      expect(call?.[1]?.method).toBe("GET");
    }),
    request,
  );
});

it("passes an opaque pagination cursor through and rejects an out-of-range limit", () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ cursor: "next/+", records: [{ uri, cid, value }] }),
    )
    .mockResolvedValueOnce(Response.json({ records: [] }));

  const endpoint = Repo.listRecords(record);

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;
      const params = { repo, collection, limit: 5 } as const;

      const first = yield* xrpc.query(endpoint, {
        origin,
        params: { repo, collection },
      });

      expect(first).toEqual({
        cursor: "next/+",
        records: [{ uri, cid, value: { $type: collection, count: 42 } }],
      });

      if (first.cursor === undefined)
        return yield* Effect.die("Expected a cursor");
      yield* xrpc.query(endpoint, {
        origin,
        params: { ...params, cursor: first.cursor },
      });

      const invalid = yield* Effect.flip(
        xrpc.query(endpoint, { origin, params: { ...params, limit: 101 } }),
      );

      expect(invalid._tag).toBe("XrpcRequestError");
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[0]?.[0]).toHaveProperty(
        "href",
        `${origin}/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(repo)}&collection=${collection}&limit=50`,
      );
      expect(request.mock.calls[1]?.[0]).toHaveProperty(
        "href",
        `${origin}/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(repo)}&collection=${collection}&limit=5&cursor=next%2F%2B`,
      );
    }),
    request,
  );
});

it("decodes the external commit schema and keeps new validation statuses open", () => {
  const commit = { cid, rev: "3jzfcijpj2z2a" };

  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json({ uri, cid, commit, validationStatus: "future-status" }),
    );

  const endpoint = Repo.createRecord(record);

  expectTypeOf(endpoint.errors).toEqualTypeOf<readonly ["InvalidSwap"]>();

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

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
  const request = vi.fn<typeof fetch>();
  const endpoint = Repo.createRecord(Schema.Struct({ count: Schema.Int }));

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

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

it("encodes the record on create and reports InvalidSwap as a declared error", () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json({ error: "InvalidSwap" }, { status: 400 }),
    );

  return run(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;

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
      const body = call?.[1]?.body;

      if (!(body instanceof Uint8Array))
        return yield* Effect.die("Expected a JSON request body");

      const data = yield* Schema.decodeEffect(
        Schema.fromJsonString(Schema.JsonObject),
      )(new TextDecoder().decode(body));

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
