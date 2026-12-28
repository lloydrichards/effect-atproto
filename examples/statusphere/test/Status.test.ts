// The record schema comes from ../lexicons/status.json.
import { XrpcClient } from "@effect-atproto/core";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, it, vi } from "vitest";
import { CurrentAccount, scope, Status, syncStatuses } from "../Status";

const did = "did:example:alice";
const origin = "https://pds.example.com";
const uri = `at://${did}/${Status.nsid}/3k3j5tcp4432a`;
const cid = "bafyreif2pall7dybz7vecqka3zo24irdwabwdi4wc55jznaq75q7eaavvu";

const value = {
  $type: Status.nsid,
  status: "😊",
  createdAt: "2026-01-01T00:00:00.000Z",
};

function account(granted: string) {
  const write = vi.fn<XrpcClient.OAuthSession["fetchHandler"]>();
  const read = vi.fn<typeof FetchHttpClient.Fetch.Service>();

  const session = XrpcClient.fromOAuthSession({
    did,
    getTokenInfo: vi
      .fn<XrpcClient.OAuthSession["getTokenInfo"]>()
      .mockResolvedValue({
        aud: origin,
        sub: did,
        scope: granted,
      }),
    fetchHandler: write,
  });

  const layer = Layer.mergeAll(
    Layer.effect(CurrentAccount, session),
    XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer)),
    Layer.succeed(FetchHttpClient.Fetch, read),
  );

  return { layer, read, write };
}

it("keeps valid history for a read-only grant and skips invalid or foreign entries", () => {
  const { layer, read, write } = account("atproto");
  read.mockResolvedValueOnce(
    Response.json({
      records: [
        { uri, cid, value: { ...value, status: "😊😊" } },
        {
          uri: `at://did:example:bob/${Status.nsid}/3k3j5tcp4432a`,
          cid,
          value,
        },
        { uri, cid, value },
      ],
    }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const result = yield* syncStatuses("🤩");

      expect(result).toEqual({ canPost: false, records: [value] });
      expect(write).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(layer)),
  );
});

it("distinguishes an acknowledged post from a failed refresh and reloads without posting again", () => {
  const { layer, read, write } = account(scope);
  write.mockResolvedValueOnce(
    Response.json({ uri, cid }, { headers: { "DPoP-Nonce": "test-nonce" } }),
  );
  read
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ records: [{ uri, cid, value }] }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const failure = yield* Effect.flip(syncStatuses(value.status));
      expect(failure).toMatchObject({
        _tag: "HistoryReadFailed",
        posted: true,
      });

      const refreshed = yield* syncStatuses();
      expect(refreshed.records).toEqual([value]);
      expect(write).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(2);
    }).pipe(Effect.provide(layer)),
  );
});

it("reports a failed initial read without suggesting a post succeeded", () => {
  const { layer, read, write } = account(scope);
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const failure = yield* Effect.flip(syncStatuses());

      expect(failure).toMatchObject({
        _tag: "HistoryReadFailed",
        posted: false,
      });
      expect(write).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer)),
  );
});
