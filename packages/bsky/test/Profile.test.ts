// https://github.com/bluesky-social/bsky/blob/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky/actor/getProfile.json
import { XrpcClient } from "@effect-atproto/core";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, expectTypeOf, it, vi } from "vitest";
import { Profile } from "../src/index.js";

const origin = "https://appview.example.org";
const did = "did:plc:alice";
const handle = "alice.example.org";

const layer = XrpcClient.Client.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

it("projects the public fields and checks the requested DID only on DID lookups", () => {
  const view = { did, handle, displayName: "Alice", description: "A profile" };

  const request = vi
    .fn<typeof FetchHttpClient.Fetch.Service>()
    .mockResolvedValueOnce(Response.json({ ...view, viewer: { muted: true } }))
    .mockResolvedValueOnce(Response.json({ ...view, did: "did:plc:bob" }))
    .mockResolvedValueOnce(Response.json({ did, handle }));

  const get = Profile.get({ origin, actor: did });

  expectTypeOf(get).toEqualTypeOf<
    Effect.Effect<Profile.View, XrpcClient.UnaryError<never>, XrpcClient.Client>
  >();

  return Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* get).toEqual(view);
      expect(yield* Effect.flip(get)).toMatchObject({
        _tag: "XrpcResponseError",
        reason: "schema",
      });
      expect(yield* Profile.get({ origin, actor: "old.example.org" })).toEqual({
        did,
        handle,
      });
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, request),
      Effect.provide(layer),
    ),
  );
});

it("rejects invalid identifiers locally and preserves undeclared AppView errors", () => {
  const request = vi
    .fn<typeof FetchHttpClient.Fetch.Service>()
    .mockResolvedValueOnce(
      Response.json({ error: "ProfileUnavailable" }, { status: 404 }),
    );

  return Effect.runPromise(
    Effect.gen(function* () {
      const invalid = yield* Effect.flip(
        Profile.get({ origin, actor: "invalid." }),
      );

      expect(invalid).toMatchObject({
        _tag: "XrpcRequestError",
        reason: "params",
      });
      expect(request).not.toHaveBeenCalled();
      expect(
        yield* Effect.flip(Profile.get({ origin, actor: handle })),
      ).toMatchObject({
        _tag: "XrpcRemoteError",
        status: 404,
        reason: { _tag: "Undeclared", code: "ProfileUnavailable" },
      });
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, request),
      Effect.provide(layer),
    ),
  );
});
