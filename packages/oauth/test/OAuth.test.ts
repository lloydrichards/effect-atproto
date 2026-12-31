// https://atproto.com/specs/oauth — the adapter verifies issuer and grant ownership.
import { Effect, Inspectable, Redacted, Schema } from "effect";
import { expect, expectTypeOf, it, vi } from "vitest";
import { Syntax, Xrpc, type XrpcClient } from "#core";
import * as OAuth from "../src/index.js";
import {
  type Adapter,
  matchesGrant,
  RestoreError,
  SessionId,
  Sessions,
  type StoreError,
} from "../src/index.js";

const did = Syntax.Did.make("did:web:alice.example.com");
const id = SessionId.make("grant");
const binding = Redacted.make("initiator");

const fixture = () => {
  const send = vi.fn(() =>
    Effect.fail(new RestoreError({ reason: "reauthorize" })),
  );

  const adapter = {
    beginLogin: vi.fn<Adapter["beginLogin"]>(),
    completeLogin: vi.fn<Adapter["completeLogin"]>(),
    restore: vi.fn(() =>
      Effect.succeed({
        did,
        origin: "https://pds.example.com",
        scope: "atproto",
        send,
      }),
    ),
    signOut: vi.fn<Adapter["signOut"]>(),
  };

  return { adapter, send, layer: Sessions.layer(Effect.succeed(adapter)) };
};

it("rejects malformed scopes and ambiguous callbacks before calling the provider", () => {
  const { adapter, layer } = fixture();

  return Effect.runPromise(
    Effect.gen(function* () {
      const sessions = yield* Sessions;

      yield* Effect.forEach(
        [["other"], ["atproto", "one two"]],
        Effect.fnUntraced(function* (scopes) {
          const error = yield* Effect.flip(
            sessions.beginLogin({
              account: did,
              scopes,
              binding,
              continuation: "home",
            }),
          );

          expect(error).toMatchObject({
            _tag: "OAuthLoginError",
            reason: "scope",
          });
        }),
      );

      yield* Effect.forEach(
        ["&code=b", "&state=b", "&iss=b", "&error=denied"],
        Effect.fnUntraced(function* (suffix) {
          const params = new URLSearchParams("code=a&state=a&iss=a" + suffix);

          const error = yield* Effect.flip(
            sessions.completeLogin(params, { binding }),
          );

          expect(error).toMatchObject({
            _tag: "OAuthLoginError",
            reason: "callback",
          });
        }),
      );

      expect(adapter.beginLogin).not.toHaveBeenCalled();
      expect(adapter.completeLogin).not.toHaveBeenCalled();
    }).pipe(Effect.provide(layer)),
  );
});

it("retains a managed send failure without replaying a write", () => {
  const { layer, send } = fixture();

  const write = Xrpc.procedure("com.example.note.save", {
    input: Xrpc.json(Schema.String),
  });

  const program = Sessions.use((sessions) => sessions.restore(id)).pipe(
    Effect.flatMap(({ client }) => client.procedure(write, { input: "hello" })),
    Effect.catchReason("XrpcSessionTransportError", "Send", ({ cause }) => {
      expectTypeOf(cause).toEqualTypeOf<RestoreError | StoreError>();
      expect(cause).toMatchObject({
        _tag: "OAuthRestoreError",
        reason: "reauthorize",
      });

      return Effect.succeed("handled");
    }),
  );

  expectTypeOf<Effect.Services<typeof program>>().toEqualTypeOf<Sessions>();
  expectTypeOf<Syntax.Did>().not.toMatchTypeOf<SessionId>();

  return Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* program).toBe("handled");
      expect(send).toHaveBeenCalledTimes(1);
    }).pipe(Effect.provide(layer)),
  );
});

it("checks the subject and baseline permission on an unnormalized token response", () => {
  const matches = matchesGrant(did);

  const response = {
    sub: did,
    scope: "atproto repo:com.example.note",
    token_type: "DPoP",
  };

  expect(matches(response)).toBe(true);
  expect(matches({ ...response, sub: "did:web:other.example.com" })).toBe(
    false,
  );
  expect(matches({ ...response, scope: "other-atproto" })).toBe(false);
  expect(matches({ ...response, token_type: "Bearer" })).toBe(false);
  expect(matches({})).toBe(false);
});

const origin = "https://pds.example.com";

const get = Xrpc.query("com.example.record.get", {
  params: Schema.Struct({ key: Schema.String }),
  output: Xrpc.json(Schema.Struct({ count: Schema.FiniteFromString })),
});

it("separates OAuth binding errors from sanitized send failures", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const rejection = { message: "private provider failure" };

      const session = {
        did,
        getTokenInfo: vi
          .fn<OAuth.Session["getTokenInfo"]>()
          .mockResolvedValue({ aud: origin, sub: did, scope: "atproto" }),
        fetchHandler: vi
          .fn<OAuth.Session["fetchHandler"]>()
          .mockRejectedValue(rejection),
      };

      const bind = OAuth.fromSession(session);
      expectTypeOf<
        Effect.Success<typeof bind>
      >().toEqualTypeOf<OAuth.Account>();
      expectTypeOf<Effect.Error<typeof bind>>().toEqualTypeOf<
        OAuth.SessionError | XrpcClient.SessionOriginError
      >();
      const account = yield* bind;
      const attempt = account.client.query(get, { params: { key: "self" } });
      expectTypeOf<Effect.Error<typeof attempt>>().toEqualTypeOf<
        | XrpcClient.UnaryError<never>
        | XrpcClient.SessionTransportError<OAuth.SendError>
      >();
      const failure = yield* Effect.flip(attempt);
      expect(failure).toMatchObject({
        _tag: "XrpcSessionTransportError",
        reason: { _tag: "Send", cause: { _tag: "OAuthSendError" } },
      });
      expect(Inspectable.toStringUnknown(failure)).not.toContain(
        rejection.message,
      );

      const invalid = yield* Effect.flip(
        OAuth.fromSession({
          ...session,
          getTokenInfo: vi
            .fn<OAuth.Session["getTokenInfo"]>()
            .mockRejectedValue(rejection),
        }),
      );

      expect(invalid).toMatchObject({
        _tag: "OAuthSessionError",
        reason: "token-info",
      });
    }),
  ));
