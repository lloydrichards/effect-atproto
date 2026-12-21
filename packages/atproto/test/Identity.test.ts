// https://atproto.com/specs/did#did-documents and https://atproto.com/specs/handle
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, it, vi } from "vitest";
import { Identity } from "../src/index.js";

const did = "did:plc:z72i7hdynmk6r22z27h6tvur";
const otherDid = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const localDid = "did:web:localhost%3A9001";

const provideResolver = <A, E>(
  program: Effect.Effect<A, E, Identity.Resolver>,
  fetch: typeof globalThis.fetch,
  options?: Identity.ResolverOptions,
) =>
  program.pipe(
    Effect.provide(
      Identity.Resolver.layer(options).pipe(
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
    Effect.provideService(FetchHttpClient.Fetch, fetch),
  );

it("validates identifier syntax independently of resolution policy", () => {
  const isHandle = Schema.is(Identity.Handle);
  const isDid = Schema.is(Identity.Did);

  expect(isHandle("Alice.test")).toBe(true);
  expect(isHandle("bad-.example.com")).toBe(false);
  expect(isDid("did:other:::identity")).toBe(true);
  expect(isDid("did:other:identity:")).toBe(false);
  expect(isDid("did:other:identity#key")).toBe(false);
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

it("derives a DID document URL only for a supported Web DID hostname", () => {
  expect(Identity.parseWebDid("did:web:pds.example.com")?.url.href).toBe(
    "https://pds.example.com/.well-known/did.json",
  );
  expect(Identity.parseWebDid("did:web:pds.example.com:user")).toBeUndefined();
  expect(
    Identity.parseWebDid("did:web:pds.example.com%3A8443"),
  ).toBeUndefined();
  expect(
    Identity.parseWebDid("did:web:pds.example.com@other.example.com"),
  ).toBeUndefined();
  expect(Identity.parseWebDid("did:web:something.local")).toBeUndefined();
  expect(Identity.parseWebDid(localDid)).toBeUndefined();
  expect(
    Identity.parseWebDid(localDid, { allowDevelopment: true })?.url.href,
  ).toBe("http://localhost:9001/.well-known/did.json");
});

it("resolves an HTTPS handle against the PLC document and reads its PDS origin", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(` ${did}\n`))
        .mockResolvedValueOnce(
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

      const identity = yield* provideResolver(
        Identity.Resolver.use((resolver) =>
          resolver.resolveHandle("Alice.Example.com"),
        ),
        request,
      );

      expect(identity.did).toBe(did);
      expect(identity.handle).toBe("alice.example.com");
      expect(Identity.pdsOrigin(identity.document)).toBe(
        "https://pds.example.com:8443",
      );
      expect(request.mock.calls[0]?.[0]).toHaveProperty(
        "href",
        "https://alice.example.com/.well-known/atproto-did",
      );
      expect(request.mock.calls[1]?.[0]).toHaveProperty(
        "href",
        `https://plc.directory/${encodeURIComponent(did)}`,
      );
      expect(request.mock.calls[1]?.[1]).toMatchObject({
        redirect: "error",
        credentials: "omit",
      });
    }),
  ));

it("checks a local DID against an injected handle lookup", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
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

      const lookup = vi.fn(() => Effect.succeed(localDid));

      const identity = yield* provideResolver(
        Identity.Resolver.use((resolver) => resolver.resolveDid(localDid)),
        request,
        { allowDevelopment: true, lookupHandle: lookup },
      );

      expect(lookup).toHaveBeenCalledExactlyOnceWith("alice.test");
      expect(identity.handle).toBe("alice.test");
      expect(Identity.pdsOrigin(identity.document)).toBeUndefined();
      expect(
        Identity.pdsOrigin(identity.document, { allowDevelopment: true }),
      ).toBe("http://localhost:9001");
    }),
  ));

it("fails when the DID document returns a different identity or a different claimed handle", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ id: otherDid }))
        .mockResolvedValueOnce(
          Response.json({
            id: did,
            alsoKnownAs: ["at://bob.example.com", "at://alice.example.com"],
          }),
        );

      const errors = yield* provideResolver(
        Identity.Resolver.use((resolver) =>
          Effect.gen(function* () {
            const wrongDid = yield* Effect.flip(
              resolver.resolveDidDocument(did),
            );

            const wrongHandle = yield* Effect.flip(
              resolver.resolveHandle("alice.example.com"),
            );

            return { wrongDid, wrongHandle };
          }),
        ),
        request,
        { lookupHandle: () => Effect.succeed(did) },
      );

      expect(errors.wrongDid.reason).toBe("document-mismatch");
      expect(errors.wrongHandle.reason).toBe("handle-mismatch");
    }),
  ));

it("rejects a reserved handle before I/O and distinguishes a missing document", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 404 }));

      const errors = yield* provideResolver(
        Identity.Resolver.use((resolver) =>
          Effect.gen(function* () {
            const reserved = yield* Effect.flip(
              resolver.resolveHandle("alice.local"),
            );

            const missing = yield* Effect.flip(
              resolver.resolveDidDocument(did),
            );

            return { reserved, missing };
          }),
        ),
        request,
      );

      expect(errors.reserved.reason).toBe("invalid-handle");
      expect(errors.missing.reason).toBe("document-not-found");
      expect(errors.missing.status).toBe(404);
      expect(request).toHaveBeenCalledTimes(1);
    }),
  ));
