// The record schema comes from ../lexicons/status.json.
import { Syntax, XrpcClient } from "effect-atproto";
import { Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { TestHost } from "effect/ui/testing";
import { expect, it, vi } from "vitest";
import { Browser } from "../Browser";
import {
  Sessions,
  SessionId,
  RestoreError,
  StoreError,
  type Adapter,
} from "effect-atproto/oauth";
import { Message } from "../Account";
import { App } from "../main";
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
  const write = vi.fn<() => Effect.Effect<Response, RestoreError>>();
  const read = vi.fn<typeof FetchHttpClient.Fetch.Service>();

  const id = SessionId.make("test-grant");

  const session = {
    did: Syntax.Did.make(did),
    origin,
    scope: granted,
    send: write,
  };

  const restore = vi.fn<() => Effect.Effect<typeof session, RestoreError>>(() =>
    Effect.succeed(session),
  );

  const signOut = vi.fn<Adapter["signOut"]>();

  const sessions = Sessions.layer(
    Effect.succeed({
      beginLogin: vi.fn(),
      completeLogin: vi.fn(),
      signOut,
      restore,
    }),
  );

  const layer = Layer.mergeAll(
    Layer.effect(
      CurrentAccount,
      Sessions.use((owner) => owner.restore(id)),
    ).pipe(Layer.provide(sessions)),
    XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer)),
    Layer.succeed(FetchHttpClient.Fetch, read),
  );

  return { layer, read, write, session, sessions, restore, id, signOut };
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

function browser() {
  const { session, read, write, sessions, restore, id, signOut } =
    account(scope);

  const layer = Layer.mergeAll(
    TestHost.layer(),
    sessions,
    Layer.succeed(Browser, {
      selected: Effect.succeedSome(id),
      binding: Redacted.make("tab"),
      callback: Option.none(),
      navigate: vi.fn(),
    }),
    Layer.succeed(FetchHttpClient.Fetch, read),
  );

  return { layer, session, read, write, restore, id, signOut };
}

it.for([
  ["HTTP failure", new Response(null, { status: 503 })],
  ["empty history", Response.json({ records: [] })],
  [
    "different URI",
    Response.json({
      records: [
        { uri: `at://${did}/${Status.nsid}/3k3j5tcp4432b`, cid, value },
      ],
    }),
  ],
  [
    "different CID",
    Response.json({
      records: [
        {
          uri,
          cid: "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
          value,
        },
      ],
    }),
  ],
  [
    "invalid record",
    Response.json({
      records: [{ uri, cid, value: { ...value, status: "😊😊" } }],
    }),
  ],
] as const)(
  "keeps an acknowledged post distinct from an unavailable refresh (%s)",
  ([, refresh]) => {
    const { layer, read, write } = browser();
    write.mockReturnValueOnce(
      Effect.succeed(
        Response.json(
          { uri, cid },
          { headers: { "DPoP-Nonce": "test-nonce" } },
        ),
      ),
    );
    read
      .mockResolvedValueOnce(Response.json({ records: [] }))
      .mockResolvedValueOnce(refresh)
      .mockResolvedValueOnce(Response.json({ records: [{ uri, cid, value }] }));

    return Effect.runPromise(
      Effect.gen(function* () {
        const page = yield* TestHost.mount(App, {});
        yield* TestHost.settle;
        expect(page.text()).toContain("Pick an emoji to post publicly");

        page.send(Message.PickedStatus({ status: value.status }));
        yield* TestHost.settle;
        expect(page.text()).toContain(
          "Posted. Reload to refresh your history.",
        );
        expect(write).toHaveBeenCalledTimes(1);
        expect(page.model()?.canPost).toBe(false);

        const reloaded = yield* TestHost.mount(App, {});
        yield* TestHost.settle;
        expect(reloaded.model()?.records).toEqual([value]);
        expect(write).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(3);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  },
);

it("reports a failed initial read without suggesting a post succeeded", () => {
  const { layer, read, write } = account(scope);
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const failure = yield* Effect.flip(syncStatuses());

      expect(failure).toMatchObject({
        _tag: "HistoryUnavailable",
        posted: false,
      });
      expect(write).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer)),
  );
});

it.for(["expired session", "lost permission"])(
  "explains a skipped post after %s",
  (reason) => {
    const { layer, read, write, restore, session } = browser();
    read
      .mockResolvedValueOnce(Response.json({ records: [{ uri, cid, value }] }))
      .mockResolvedValueOnce(Response.json({ records: [{ uri, cid, value }] }));

    return Effect.runPromise(
      Effect.gen(function* () {
        const page = yield* TestHost.mount(App, {});
        yield* TestHost.settle;
        expect(page.model()?.canPost).toBe(true);

        if (reason === "expired session")
          restore.mockReturnValueOnce(
            Effect.fail(new RestoreError({ reason: "reauthorize" })),
          );
        else
          restore.mockReturnValueOnce(
            Effect.succeed({ ...session, scope: "atproto" }),
          );

        page.send(Message.PickedStatus({ status: "🤩" }));
        yield* TestHost.settle;
        expect(page.model()).toMatchObject({ did, canPost: false });
        expect(page.text()).toContain("Nothing was posted.");
        expect(page.text()).toContain(
          reason === "expired session"
            ? "Couldn’t restore your account"
            : "Allow posting",
        );
        expect(write).not.toHaveBeenCalled();
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  },
);

it("finds the acknowledged record even when another status is newer", () => {
  const { layer, read, write } = account(scope);
  write.mockReturnValueOnce(
    Effect.succeed(
      Response.json({ uri, cid }, { headers: { "DPoP-Nonce": "test-nonce" } }),
    ),
  );

  const newer = {
    ...value,
    status: "🥹",
    createdAt: "2026-01-02T00:00:00.000Z",
  };

  read.mockResolvedValueOnce(
    Response.json({
      records: [
        { uri: `at://${did}/${Status.nsid}/3k3j5tcp4432b`, cid, value: newer },
        { uri, cid, value },
      ],
    }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const result = yield* syncStatuses(value.status);
      expect(result).toEqual({ canPost: true, records: [newer, value] });
      expect(write).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(layer)),
  );
});

it("keeps the account after failed local closure and reports uncertain revocation separately", () => {
  const { layer, read, id, signOut } = browser();
  read.mockResolvedValueOnce(Response.json({ records: [] }));
  signOut
    .mockReturnValueOnce(Effect.fail(new StoreError()))
    .mockReturnValueOnce(Effect.succeed("unconfirmed"));

  return Effect.runPromise(
    Effect.gen(function* () {
      const page = yield* TestHost.mount(App, {});
      yield* TestHost.settle;
      page.send(Message.ClickedSignOut());
      yield* TestHost.settle;
      expect(signOut).toHaveBeenCalledWith(id);
      expect(page.model()?.did).toBe(did);
      expect(page.text()).toContain("Couldn’t sign out.");

      page.send(Message.ClickedSignOut());
      yield* TestHost.settle;
      expect(page.model()?.did).toBeNull();
      expect(page.text()).toContain("Signed out locally.");
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
});
