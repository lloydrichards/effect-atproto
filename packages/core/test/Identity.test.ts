// https://atproto.com/specs/did#did-documents and https://atproto.com/specs/handle
import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import { expect, expectTypeOf, it } from "vitest";
import { Identity, type Syntax, XrpcClient } from "../src/index.js";
import { scriptedHttp } from "./support/http.js";

const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const otherDid = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const localDid = "did:web:localhost%3A9001";

const withResolver = (
  http: ReturnType<typeof scriptedHttp>,
  options?: Identity.ResolverOptions,
) =>
  Effect.provide(
    Identity.Resolver.layer(options).pipe(Layer.provideMerge(http.layer)),
  );

// ../lexicons/com.atproto.identity.resolveHandle.json
it("looks up a handle in one XRPC request and leaves reverse verification to the resolver", () => {
  const origin = "https://lookup.example.com";
  const handle = "alice.example.com";

  const http = scriptedHttp(Response.json({ did }));

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const result = yield* xrpc.query(Identity.resolveHandleQuery, {
        origin,
        params: { handle },
      });

      expect(result).toEqual({ did });
      expect(http.requests).toMatchObject([
        {
          url: `${origin}/xrpc/com.atproto.identity.resolveHandle?handle=${handle}`,
          method: "GET",
        },
      ]);
    }).pipe(Effect.provide(http.client)),
  );
});

it("distinguishes a missing handle from malformed lookup data", () => {
  const http = scriptedHttp(
    Response.json({ error: "HandleNotFound" }, { status: 400 }),
    Response.json({ did: "invalid" }),
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient.Client;

      const lookup = (handle: Syntax.Handle) =>
        xrpc.query(Identity.resolveHandleQuery, {
          origin: "https://lookup.example.com",
          params: { handle },
        });

      const invalid = yield* Effect.flip(lookup("bad-.example.com"));
      expect(invalid._tag).toBe("XrpcRequestError");
      expect(http.requests).toHaveLength(0);
      const missing = yield* Effect.flip(lookup("missing.example.com"));
      expect(missing).toMatchObject({
        _tag: "XrpcRemoteError",
        reason: { _tag: "Declared", code: "HandleNotFound" },
      });
      const malformed = yield* Effect.flip(lookup("alice.example.com"));
      expect(malformed._tag).toBe("XrpcResponseError");
    }).pipe(Effect.provide(http.client)),
  );
});

it("selects only account-controlled signing keys in document order", () => {
  const key = {
    id: "#atproto",
    controller: did,
    type: "Multikey",
    publicKeyMultibase: "z1234",
  };

  expect(
    Identity.signingKeys({
      id: did,
      verificationMethod: [
        { ...key, controller: otherDid },
        key,
        { ...key, id: "#other" },
        { ...key, id: did + "#atproto", publicKeyMultibase: "z5678" },
      ],
    }),
  ).toEqual(["did:key:z1234", "did:key:z5678"]);
});

const url = (identifier: string, allowDevelopment = false) =>
  Option.map(
    Identity.parseWebDid(identifier, { allowDevelopment }),
    (parsed) => parsed.url.href,
  );

it("derives a DID document URL only for a supported Web DID hostname", () => {
  expect(url("did:web:pds.example.com")).toEqual(
    Option.some("https://pds.example.com/.well-known/did.json"),
  );
  expect(url("did:web:pds.example.com:user")).toEqual(Option.none());
  expect(url("did:web:pds.example.com%3A8443")).toEqual(Option.none());
  expect(url("did:web:pds.example.com@other.example.com")).toEqual(
    Option.none(),
  );
  expect(url("did:web:something.local")).toEqual(Option.none());
  expect(url(localDid)).toEqual(Option.none());
  expect(url(localDid, true)).toEqual(
    Option.some("http://localhost:9001/.well-known/did.json"),
  );
});

it("resolves an HTTPS handle against the PLC document and reads its PDS origin", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const http = scriptedHttp(
        new Response(` ${did}\n`),
        Response.json({
          id: did,
          alsoKnownAs: ["at://example.com/path", "at://alice.example.com"],
          service: [
            {
              id: `${did}#atproto_pds`,
              type: "AtprotoPersonalDataServer",
              serviceEndpoint: "https://pds.example.com:8443",
            },
          ],
        }),
      );

      const identity = yield* Identity.Resolver.use((resolver) =>
        resolver.resolveHandle("Alice.Example.com"),
      ).pipe(withResolver(http));

      expect(identity.did).toBe(did);
      expect(identity.handle).toBe("alice.example.com");
      expect(Identity.pdsOrigin(identity.document)).toEqual(
        Option.some("https://pds.example.com:8443"),
      );
      expect(http.requests).toMatchObject([
        { url: "https://alice.example.com/.well-known/atproto-did" },
        {
          url: `https://plc.directory/${encodeURIComponent(did)}`,
          redirect: "error",
          credentials: "omit",
        },
      ]);
    }),
  ));

it("checks a local DID against an injected handle lookup", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const http = scriptedHttp(
        Response.json({
          id: localDid,
          alsoKnownAs: ["at://ALICE.test"],
          service: [
            {
              id: "#atproto_pds",
              type: "AtprotoPersonalDataServer",
              serviceEndpoint: "http://localhost:9001",
            },
          ],
        }),
      );

      const lookups: Array<string> = [];

      const identity = yield* Identity.Resolver.use((resolver) =>
        resolver.resolveDid(localDid),
      ).pipe(
        withResolver(http, {
          allowDevelopment: true,
          lookupHandle: (handle) =>
            Effect.sync(() => {
              lookups.push(handle);

              return Option.some(localDid);
            }),
        }),
      );

      expect(lookups).toEqual(["alice.test"]);
      expect(identity.handle).toBe("alice.test");
      expect(Identity.pdsOrigin(identity.document)).toEqual(Option.none());
      expect(
        Identity.pdsOrigin(identity.document, { allowDevelopment: true }),
      ).toEqual(Option.some("http://localhost:9001"));
    }),
  ));

it("fails when the DID document returns a different identity or a different claimed handle", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const http = scriptedHttp(
        Response.json({ id: otherDid }),
        Response.json({
          id: did,
          alsoKnownAs: ["at://bob.example.com", "at://alice.example.com"],
        }),
      );

      const errors = yield* Identity.Resolver.use((resolver) =>
        Effect.gen(function* () {
          const wrongDid = yield* Effect.flip(resolver.resolveDidDocument(did));

          const wrongHandle = yield* Effect.flip(
            resolver.resolveHandle("alice.example.com"),
          );

          return { wrongDid, wrongHandle };
        }),
      ).pipe(
        withResolver(http, { lookupHandle: () => Effect.succeedSome(did) }),
      );

      expect(errors.wrongDid.reason._tag).toBe("DocumentMismatch");
      expect(errors.wrongHandle.reason._tag).toBe("HandleMismatch");
    }),
  ));

it("reports a missing handle without fetching a document when the lookup returns None", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const http = scriptedHttp();

      const failure = yield* Identity.Resolver.use((resolver) =>
        Effect.flip(resolver.resolveHandle("alice.example.com")),
      ).pipe(withResolver(http, { lookupHandle: () => Effect.succeedNone }));

      expect(failure.reason).toEqual({ _tag: "HandleNotFound" });
      expect(http.requests).toEqual([]);
    }),
  ));

it("rejects a reserved handle before I/O and distinguishes a missing document", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const http = scriptedHttp(new Response(null, { status: 404 }));

      const errors = yield* Identity.Resolver.use((resolver) =>
        Effect.gen(function* () {
          const reserved = yield* Effect.flip(
            resolver.resolveHandle("alice.local"),
          );

          const missing = yield* Effect.flip(resolver.resolveDidDocument(did));

          return { reserved, missing };
        }),
      ).pipe(withResolver(http));

      expect(errors.reserved.reason._tag).toBe("InvalidHandle");
      expect(errors.missing.reason).toEqual({
        _tag: "DocumentNotFound",
        status: 404,
      });
      expect(http.requests).toHaveLength(1);
    }),
  ));

it.each([false, true])(
  "keeps lookup statuses and connection errors distinct with filtering %s",
  (filtered) => {
    const http = scriptedHttp(
      new Response(null, { status: 404 }),
      new Response(null, { status: 404 }),
      new Response(null, { status: 429 }),
      new Response(null, { status: 500 }),
    );

    const layer = Identity.Resolver.layer();
    expectTypeOf<
      Layer.Success<typeof layer>
    >().toEqualTypeOf<Identity.Resolver>();
    expectTypeOf<Layer.Error<typeof layer>>().toEqualTypeOf<never>();
    expectTypeOf<
      Layer.Services<typeof layer>
    >().toEqualTypeOf<HttpClient.HttpClient>();

    const transport = filtered
      ? Layer.effect(
          HttpClient.HttpClient,
          Effect.map(HttpClient.HttpClient, HttpClient.filterStatusOk),
        ).pipe(Layer.provideMerge(http.layer))
      : http.layer;

    return Effect.runPromise(
      Effect.gen(function* () {
        const resolver = yield* Identity.Resolver;

        const missing = yield* Effect.flip(
          resolver.resolveHandle("alice.example.com"),
        );

        expect(missing.reason).toEqual({ _tag: "HandleNotFound", status: 404 });

        const lookup = Effect.flip(resolver.resolveDidDocument(did));
        expect((yield* lookup).reason).toEqual({
          _tag: "DocumentNotFound",
          status: 404,
        });
        expect((yield* lookup).reason).toEqual({ _tag: "Status", status: 429 });
        expect((yield* lookup).reason).toEqual({ _tag: "Status", status: 500 });

        // With no remaining responses the scripted transport rejects the request.
        const disconnected = yield* lookup;
        expect(disconnected.reason._tag).toBe("Transport");
        expect(disconnected.cause).toBeDefined();
      }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(transport)))),
    );
  },
);
