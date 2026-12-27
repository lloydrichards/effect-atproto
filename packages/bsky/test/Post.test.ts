// https://github.com/bluesky-social/bsky/blob/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky/feed/post.json
import { type AtUri, type Syntax, XrpcClient } from "@effect-atproto/core";
import { Data, Effect, Layer, Schema, String as Str } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { expect, expectTypeOf, it, vi } from "vitest";
import { Post } from "../src/index.js";

it("checks graphemes and UTF-8 bytes independently", () => {
  expectTypeOf<Post.Draft["text"]>().toEqualTypeOf<string>();
  expectTypeOf<string>().not.toExtend<Post.Text>();
  expectTypeOf<Post.PlainTextRecord["text"]>().toEqualTypeOf<Post.Text>();
  expectTypeOf<Post.Receipt["uri"]>().toEqualTypeOf<AtUri.Record>();
  const valid = Schema.is(Post.Text);
  const maxBytes = Str.repeat("👨‍👩‍👧‍👦", 120);
  const maxGraphemes = Str.repeat("👍🏽", 300);

  expect(valid(maxBytes)).toBe(true);
  expect(valid(maxBytes + "a")).toBe(false);
  expect(valid(maxGraphemes)).toBe(true);
  expect(valid(maxGraphemes + "a")).toBe(false);
  expect(valid("\ud800")).toBe(false);
});

const origin = "https://pds.example.org";
const repo = "did:plc:alice";
const text = "A test post";
const rkey = "3jzfcijpj2z2a";
const collection = "app.bsky.feed.post";
const cid = "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu";
const uri = `at://${repo}/${collection}/${rkey}`;

const layer = XrpcClient.Client.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

it("returns the submitted clock timestamp and server key after a validated write", () => {
  const request = vi
    .fn<typeof FetchHttpClient.Fetch.Service>()
    .mockResolvedValueOnce(Response.json({ uri, cid }))
    .mockResolvedValueOnce(
      Response.json({ uri: `at://${repo}/${collection}/self`, cid }),
    )
    .mockResolvedValueOnce(
      Response.json({ uri: `at://did:plc:bob/${collection}/${rkey}`, cid }),
    );

  const create = Post.create({ origin, repo, text });
  const createdAt = "1970-01-01T00:00:01.000Z";

  expectTypeOf(create).toEqualTypeOf<
    Effect.Effect<
      Post.Receipt,
      XrpcClient.UnaryError<"InvalidSwap">,
      XrpcClient.Client
    >
  >();

  return Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(1000);
      expect(
        yield* Effect.flip(Post.create({ origin, repo, text: "" })),
      ).toMatchObject({
        _tag: "XrpcRequestError",
        reason: "input",
      });
      expect(request).not.toHaveBeenCalled();
      expect(yield* create).toEqual({ uri, cid, rkey, createdAt });
      const body = request.mock.calls[0]?.[1]?.body;

      expect(body).toBeInstanceOf(Uint8Array);
      const bytes = yield* Schema.decodeUnknownEffect(Schema.Uint8Array)(body);

      const read = Schema.decodeEffect(
        Schema.fromJsonString(
          Schema.Struct({
            repo: Schema.String,
            record: Post.PlainTextRecord,
          }),
        ),
      );

      expect(yield* read(new TextDecoder().decode(bytes))).toEqual({
        repo,
        record: { $type: collection, text, createdAt },
      });
      expect(yield* Effect.flip(create)).toMatchObject({
        _tag: "XrpcResponseError",
        reason: "schema",
      });
      expect(yield* Effect.flip(create)).toMatchObject({
        _tag: "XrpcResponseError",
        reason: "schema",
      });
      expect(request).toHaveBeenCalledTimes(3);
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, request),
      Effect.provide([layer, TestClock.layer()]),
    ),
  );
});

class Expired extends Data.TaggedError("Expired") {}

const account = Effect.fnUntraced(function* (did: Syntax.Did, pds: string) {
  const send = vi
    .fn<XrpcClient.Session<Expired>["send"]>()
    .mockReturnValueOnce(
      Effect.succeed(
        Response.json(
          { uri: `at://${did}/${collection}/${rkey}`, cid },
          { headers: { "DPoP-Nonce": "fixture" } },
        ),
      ),
    )
    .mockReturnValue(Effect.fail(new Expired()));

  const client = yield* XrpcClient.fromSession({ origin: pds, send });

  return { did, client, send };
});

it("uses the bound account and timestamp, and preserves typed send failures", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const alice = yield* account(repo, origin);
      const bob = yield* account("did:plc:bob", "https://bob.example.org");
      const createdAt = "2026-01-01T02:03:04.567890+01:00";
      const draft = { text, createdAt };
      const create = Post.createWithSession(alice, draft);

      expectTypeOf(create).toEqualTypeOf<
        Effect.Effect<
          Post.Receipt,
          | XrpcClient.UnaryError<"InvalidSwap">
          | XrpcClient.SessionTransportError<Expired>
        >
      >();
      expect(
        yield* Effect.flip(Post.createWithSession(alice, { text: "" })),
      ).toMatchObject({
        _tag: "XrpcRequestError",
        reason: "input",
      });
      expect(alice.send).not.toHaveBeenCalled();

      const [a, b] = yield* Effect.all(
        [create, Post.createWithSession(bob, draft)],
        { concurrency: 2 },
      );

      expect(a).toEqual({ uri, cid, rkey, createdAt });
      expect(b.uri).toBe(`at://${bob.did}/${collection}/${rkey}`);
      expect(alice.send.mock.calls[0]?.[0]).toBe(
        origin + "/xrpc/com.atproto.repo.createRecord",
      );
      expect(bob.send.mock.calls[0]?.[0]).toBe(
        "https://bob.example.org/xrpc/com.atproto.repo.createRecord",
      );

      const parse = Schema.decodeUnknownEffect(
        Schema.fromJsonString(
          Schema.Struct({
            repo: Schema.String,
            record: Post.PlainTextRecord,
          }),
        ),
      );

      yield* Effect.forEach(
        [alice, bob],
        Effect.fnUntraced(function* ({ did, send }) {
          expect(yield* parse(send.mock.calls[0]?.[1].body)).toEqual({
            repo: did,
            record: { $type: collection, text, createdAt },
          });
        }),
        { discard: true },
      );

      expect(yield* Effect.flip(create)).toMatchObject({
        _tag: "XrpcSessionTransportError",
        reason: { _tag: "Send", cause: { _tag: "Expired" } },
      });
      expect(alice.send).toHaveBeenCalledTimes(2);
    }),
  ));
