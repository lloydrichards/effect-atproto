// https://atproto.com/specs/oauth — resource server nonce and authorization failures.
import { Effect, Schema } from "effect";
import { expect, expectTypeOf, it, vi } from "vitest";
import {
  Xrpc,
  XrpcBody,
  XrpcRemoteError,
  XrpcSession,
  XrpcTransportError,
  type XrpcError,
} from "../src/index.js";

const origin = "https://pds.example.com";
const nonce = { "DPoP-Nonce": "resource-nonce" };

const create = Xrpc.procedure("com.example.record.create", {
  input: XrpcBody.json(Schema.Struct({ count: Schema.FiniteFromString })),
  output: XrpcBody.json(Schema.Struct({ count: Schema.FiniteFromString })),
  errors: ["Denied"] as const,
});

const get = Xrpc.query("com.example.record.get", {
  params: Schema.Struct({ key: Schema.String }),
  output: XrpcBody.json(Schema.Struct({ count: Schema.FiniteFromString })),
});

it("sends schema-encoded writes and queries to the verified PDS", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const send = vi
        .fn<XrpcSession.Session<never>["send"]>()
        .mockImplementation(() =>
          Effect.succeed(Response.json({ count: "5" }, { headers: nonce })),
        );

      const account = yield* XrpcSession.client({ origin, send });

      const options = {
        origin: "https://elsewhere.example.com",
        input: { count: 5 },
      };

      const operation = account.procedure(create, options);

      expectTypeOf(operation).toEqualTypeOf<
        Effect.Effect<{ readonly count: number }, XrpcError<"Denied">>
      >();

      expect(yield* operation).toEqual({ count: 5 });
      expect(yield* account.query(get, { params: { key: "a&b" } })).toEqual({
        count: 5,
      });

      const [write, read] = send.mock.calls;

      expect(write?.[0]).toBe(`${origin}/xrpc/${create.nsid}`);
      expect(write?.[1]).toMatchObject({
        method: "POST",
        body: '{"count":"5"}',
        credentials: "omit",
        redirect: "error",
      });
      expect(write?.[1]?.signal).toBeInstanceOf(AbortSignal);
      expect(new Headers(write?.[1]?.headers).get("content-type")).toBe(
        "application/json",
      );
      expect(read?.[0]).toBe(`${origin}/xrpc/${get.nsid}?key=a%26b`);
      expect(read?.[1]?.method).toBe("GET");
    }),
  ));

it.each([
  "https://pds.example.com/xrpc",
  "https://user:password@pds.example.com",
  "http://pds.example.com",
  "http://127.evil.example.com",
  "file:///",
])("rejects the PDS origin %s before invoking the transport", (invalidOrigin) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const send = vi.fn<XrpcSession.Session<never>["send"]>();

      const failure = yield* Effect.flip(
        XrpcSession.client({ origin: invalidOrigin, send }),
      );

      expect(failure._tag).toBe("XrpcSessionOriginError");
      expect(send).not.toHaveBeenCalled();
    }),
  ),
);

it("requires the resource-server nonce before decoding an XRPC response", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const cancel = vi.fn();

      const send = vi.fn(() =>
        Effect.succeed(new Response(new ReadableStream({ cancel }))),
      );

      const account = yield* XrpcSession.client({ origin, send });

      const failure = yield* Effect.flip(
        account.procedure(create, { input: { count: 5 } }),
      );

      expect(failure).toBeInstanceOf(XrpcTransportError);
      expect(failure).toHaveProperty(
        "cause.reason.cause.reason",
        "missing-nonce",
      );
      expect(cancel).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledOnce();
    }),
  ));

it("leaves authorization failures visible and attempts the write once", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const send = vi.fn(() =>
        Effect.succeed(
          Response.json({ error: "Denied" }, { status: 403, headers: nonce }),
        ),
      );

      const account = yield* XrpcSession.client({ origin, send });

      const failure = yield* Effect.flip(
        account.procedure(create, { input: { count: 5 } }),
      );

      expect(failure).toBeInstanceOf(XrpcRemoteError);
      expect(failure).toHaveProperty("status", 403);
      expect(failure).toHaveProperty("reason._tag", "Declared");
      expect(failure).toHaveProperty("reason.code", "Denied");
      expect(send).toHaveBeenCalledOnce();
    }),
  ));
