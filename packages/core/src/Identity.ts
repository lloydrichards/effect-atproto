/**
 * Look up account handles, verify their binding to a DID and find the
 * account's personal data server (PDS) in its DID document.
 *
 * Use {@link resolveHandleQuery} for a single XRPC query. Use {@link Resolver}
 * when you need to check that the handle and the DID document point to
 * each other. If you already have a DID, {@link Resolver.resolveDidDocument}
 * fetches the document without requiring a handle.
 *
 * ## Quickstart
 *
 * **Example** (Find the PDS for a known account DID)
 *
 * ```ts
 * import { Console, Effect, Layer, Option } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { Identity } from "@effect-atproto/core";
 *
 * const layer = Identity.Resolver.layer().pipe(
 *   Layer.provide(FetchHttpClient.layer),
 * );
 *
 * const lookup = Effect.gen(function* () {
 *   const resolver = yield* Identity.Resolver;
 *   const document = yield* resolver.resolveDidDocument(
 *     "did:plc:z72i7hdynmk6r22z27h6tvur",
 *   );
 *   const origin = Identity.pdsOrigin(document);
 *   yield* Console.log(Option.getOrElse(origin, () => "No PDS listed"));
 * });
 *
 * await Effect.runPromise(lookup.pipe(Effect.provide(layer)));
 * ```
 */

import {
  Array as Arr,
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
  String as Text,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  type HttpClientError,
  type HttpClientResponse,
} from "effect/http";
import { endpoints } from "./internal/RepoLexicons.js";
import { Did, Handle } from "./Syntax.js";

/**
 * Ask an XRPC provider for the DID associated with a handle. Pass the
 * handle without a leading `@` to {@link XrpcClient.query}.
 *
 * **Gotchas**
 *
 * A missing account can produce the declared `HandleNotFound` error.
 * A successful response gives the provider's answer. To check the DID
 * document's handle claim, pass that answer to {@link Resolver.layer}
 * through `lookupHandle` and call {@link Resolver.resolveHandle}.
 *
 * **Example** (Look up a handle on the Bluesky AppView)
 *
 * ```ts
 * import { Identity, type Syntax, XrpcClient } from "@effect-atproto/core";
 *
 * const lookup = (handle: Syntax.Handle) =>
 *   XrpcClient.query(Identity.resolveHandleQuery, {
 *     origin: "https://public.api.bsky.app",
 *     params: { handle },
 *   });
 * ```
 */
export const resolveHandleQuery =
  endpoints["com.atproto.identity.resolveHandle"];

/**
 * Decode the DID document fields used for account discovery. Only `id`
 * is required. {@link Resolver.resolveDidDocument} also checks that it
 * matches the requested DID.
 *
 * **Example** (Read the aliases in a stored document)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Identity } from "@effect-atproto/core";
 *
 * const document = Schema.decodeUnknownSync(Identity.DidDocument)({
 *   id: "did:web:alice.example.com",
 *   alsoKnownAs: ["at://alice.example.com"],
 * });
 *
 * const aliases = document.alsoKnownAs ?? [];
 * ```
 */
export const DidDocument = Schema.Struct({
  id: Did,
  alsoKnownAs: Schema.optionalKey(Schema.Array(Schema.String)),
  service: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        type: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
        serviceEndpoint: Schema.Unknown,
      }),
    ),
  ),
  verificationMethod: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});

/**
 * The discovery fields decoded by {@link DidDocument}. Use
 * {@link pdsOrigin} and {@link signingKeys} to inspect the service
 * endpoints and verification methods.
 */
export interface DidDocument extends Schema.Schema.Type<typeof DidDocument> {
  /** The only required field. The resolver checks it against the requested DID. */
  readonly id: Did;
}

const decodeMultikey = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    type: Schema.Literal("Multikey"),
    controller: Did,
    publicKeyMultibase: Schema.String.check(
      Schema.isPattern(/^z[1-9A-HJ-NP-Za-km-z]+$/),
    ),
  }),
);

/**
 * Extract account-controlled `#atproto` Multikey candidates as `did:key`
 * strings in document order. An empty array means no matching key was found.
 *
 * **Details**
 *
 * The method's controller must match the document ID. The method ID can
 * be the fragment alone or the full DID followed by that fragment.
 * Validate the curve and key bytes before using a candidate to verify
 * a signature.
 *
 * **Example** (Load signing key candidates without resolving a handle)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { Identity } from "@effect-atproto/core";
 *
 * const candidates = (did: string) =>
 *   Identity.Resolver.use((resolver) =>
 *     resolver.resolveDidDocument(did).pipe(Effect.map(Identity.signingKeys)),
 *   );
 * ```
 */
export const signingKeys = (document: DidDocument): ReadonlyArray<string> => {
  return Arr.getSomes(
    Arr.map(document.verificationMethod ?? [], (entry) =>
      decodeMultikey(entry).pipe(
        Option.filter(
          ({ controller, id }) =>
            controller === document.id &&
            (id === "#atproto" || id === `${document.id}#atproto`),
        ),
        Option.map(({ publicKeyMultibase }) => `did:key:${publicKeyMultibase}`),
      ),
    ),
  );
};

/**
 * The failing step in {@link ResolutionError}. A 404 becomes
 * `HandleNotFound` or `DocumentNotFound` according to the request.
 * `Status` carries any other rejected HTTP status. A custom lookup
 * returning `None` produces `HandleNotFound` without a status.
 */
export type ResolutionReason = Data.TaggedEnum<{
  InvalidHandle: object;
  InvalidDid: object;
  UnsupportedMethod: object;
  HandleNotFound: { readonly status?: 404 };
  DocumentNotFound: { readonly status: 404 };
  Transport: object;
  Status: { readonly status: number };
  InvalidResponse: object;
  DocumentMismatch: object;
  HandleMismatch: object;
}>;

/**
 * Construct a reason for a custom handle lookup or match a resolver failure.
 * Use `ResolutionReason.Transport()` for an unavailable lookup service.
 */
export const ResolutionReason: Data.TaggedEnum.Constructor<ResolutionReason> =
  Data.taggedEnum<ResolutionReason>();

/**
 * A handle lookup, DID document request or binding check failed.
 * Inspect `identifier` and the {@link ResolutionReason} in `reason`.
 * Transport and decoding failures can include a `cause`.
 *
 * **Example** (Treat only a missing handle as an empty result)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { Identity } from "@effect-atproto/core";
 *
 * const findAccount = (handle: string) =>
 *   Identity.Resolver.use((resolver) => resolver.resolveHandle(handle)).pipe(
 *     Effect.asSome,
 *     Effect.catchReason("IdentityResolutionError", "HandleNotFound", () =>
 *       Effect.succeedNone,
 *     ),
 *   );
 * ```
 */
export class ResolutionError extends Data.TaggedError(
  "IdentityResolutionError",
)<{
  readonly identifier: string;
  readonly reason: ResolutionReason;
  readonly cause?: unknown;
}> {}

const isHandle = Schema.is(Handle);
const isWebDid = Schema.is(Schema.TemplateLiteral(["did:web:", Schema.String]));

const isPlcDid = Schema.is(
  Schema.String.check(Schema.isPattern(/^did:plc:[a-z2-7]{24}$/)),
);

const decodeDid = Schema.decodeUnknownEffect(Did);
const decodeDocument = Schema.decodeUnknownEffect(DidDocument);
const decodeUrl = Schema.decodeUnknownOption(Schema.URLFromString);

const reservedDomains = new Set([
  "alt",
  "arpa",
  "example",
  "internal",
  "invalid",
  "local",
  "localhost",
  "onion",
]);

function isResolvableHandle(
  handle: string,
  allowDevelopment: boolean,
): handle is Handle {
  if (!isHandle(handle)) return false;

  const tld = Arr.lastNonEmpty(Text.split(Text.toLowerCase(handle), "."));

  return !reservedDomains.has(tld) && (allowDevelopment || tld !== "test");
}

/**
 * Derive a DID document URL from a hostname-level `did:web` identifier.
 * Return `None` for an unsupported method, path or invalid host.
 *
 * **Details**
 *
 * The default URL uses HTTPS. Set `allowDevelopment` to allow `.test`
 * names and HTTP on `localhost` with an optional percent-encoded port.
 *
 * **Example** (Find a local PDS's DID document URL)
 *
 * ```ts
 * import { Option } from "effect";
 * import { Identity } from "@effect-atproto/core";
 *
 * const parsed = Identity.parseWebDid("did:web:localhost%3A9001", {
 *   allowDevelopment: true,
 * });
 * const url = Option.map(parsed, (entry) => entry.url.href);
 * // Some("http://localhost:9001/.well-known/did.json")
 * ```
 */
export function parseWebDid(
  input: string,
  options: { readonly allowDevelopment?: boolean } = {},
): Option.Option<{ readonly did: `did:web:${string}`; readonly url: URL }> {
  if (!isWebDid(input)) return Option.none();
  const host = Text.slice(input, "did:web:".length);
  const allowDevelopment = options.allowDevelopment ?? false;

  if (allowDevelopment && /^localhost(?:%3A[0-9]{1,5})?$/.test(host)) {
    const url = URL.parse(
      `http://${Text.replace(host, "%3A", ":")}/.well-known/did.json`,
    );

    return url === null ? Option.none() : Option.some({ did: input, url });
  }

  if (!isResolvableHandle(host, allowDevelopment)) return Option.none();
  const url = URL.parse(`https://${host}/.well-known/did.json`);

  return url === null ? Option.none() : Option.some({ did: input, url });
}

/**
 * Read the first matching PDS service in a DID document as an HTTPS
 * origin. Return `None` if the service is missing or its endpoint is invalid.
 *
 * **Details**
 *
 * The service must have type `AtprotoPersonalDataServer` and the ID
 * `#atproto_pds` or its full DID form. The endpoint must resolve to the
 * origin's root with no credentials, query or fragment. Development mode
 * also accepts HTTP on `localhost`.
 *
 * **Example** (Read an origin with a custom port)
 *
 * ```ts
 * import { Identity } from "@effect-atproto/core";
 *
 * const origin = Identity.pdsOrigin({
 *   id: "did:web:alice.example.com",
 *   service: [{
 *     id: "#atproto_pds",
 *     type: "AtprotoPersonalDataServer",
 *     serviceEndpoint: "https://pds.example.com:8443/",
 *   }],
 * });
 * // Some("https://pds.example.com:8443")
 * ```
 */
export function pdsOrigin(
  document: DidDocument,
  options: { readonly allowDevelopment?: boolean } = {},
): Option.Option<string> {
  const service = Arr.findFirst(
    document.service ?? [],
    ({ id, type }) =>
      type === "AtprotoPersonalDataServer" &&
      (id === "#atproto_pds" || id === `${document.id}#atproto_pds`),
  );

  const parsed = Option.flatMap(service, ({ serviceEndpoint }) =>
    decodeUrl(serviceEndpoint),
  );

  if (Option.isNone(parsed)) return Option.none();
  const url = parsed.value;

  if (url.href !== `${url.origin}/`) return Option.none();

  const developmentOrigin =
    options.allowDevelopment &&
    url.protocol === "http:" &&
    url.hostname === "localhost";

  return url.protocol === "https:" || developmentOrigin
    ? Option.some(url.origin)
    : Option.none();
}

function claimedHandle(document: DidDocument) {
  for (const alias of document.alsoKnownAs ?? []) {
    if (!Text.startsWith(alias, "at://")) continue;
    const handle = Text.slice(alias, "at://".length);

    if (isHandle(handle)) return Text.toLowerCase(handle);
  }

  return undefined;
}

/**
 * An account DID, its lowercase handle and the document used to verify
 * that binding. Pass `document` to {@link pdsOrigin} to locate the account's
 * server.
 */
export interface ResolvedIdentity {
  readonly did: Did;
  readonly handle: Handle;
  readonly document: DidDocument;
}

/**
 * Options for {@link Resolver.layer}. Supply a custom handle lookup to
 * use DNS or a provider instead of the default HTTPS lookup. The resolver
 * still fetches the DID document over HTTP and checks the handle claim.
 */
export interface ResolverOptions {
  /**
   * Allow `.test` names and resolve HTTP `did:web:localhost` identifiers.
   */
  readonly allowDevelopment?: boolean;
  /**
   * Resolve a normalized handle to a DID. Return None for a missing
   * handle. The resolver checks the result against the DID document.
   */
  readonly lookupHandle?: (
    handle: Handle,
  ) => Effect.Effect<Option.Option<string>, ResolutionError>;
}

/**
 * Resolve `did:plc` and hostname-level `did:web` identifiers using an
 * Effect HTTP client. Choose `Resolver.resolveHandle` when starting
 * from a handle, or `Resolver.resolveDid` to check a DID's handle.
 */
export class Resolver extends Context.Service<
  Resolver,
  {
    /**
     * Fetch a DID document and confirm its ID matches the requested DID.
     * Use this for service discovery even when the account has no handle.
     *
     * **Gotchas**
     *
     * Aliases in `alsoKnownAs` are claims. Use `Resolver.resolveDid`
     * before treating one as a verified account handle.
     */
    readonly resolveDidDocument: (
      did: string,
    ) => Effect.Effect<DidDocument, ResolutionError>;
    /**
     * Resolve a handle to a DID and confirm that the DID document claims
     * the same handle. The result contains the lowercase handle.
     *
     * **Details**
     *
     * The resolver takes the first syntactically valid `at://` handle in
     * `alsoKnownAs`. A missing or different claim fails with `HandleMismatch`,
     * even if a later alias matches.
     *
     * **Example** (Find the PDS behind a verified handle)
     *
     * ```ts
     * import { Effect } from "effect";
     * import { Identity } from "@effect-atproto/core";
     *
     * const serverFor = (handle: string) =>
     *   Effect.gen(function* () {
     *     const resolver = yield* Identity.Resolver;
     *     const account = yield* resolver.resolveHandle(handle);
     *     return Identity.pdsOrigin(account.document);
     *   });
     * ```
     */
    readonly resolveHandle: (
      handle: string,
    ) => Effect.Effect<ResolvedIdentity, ResolutionError>;
    /**
     * Verify that the first valid handle claimed by a DID document resolves
     * back to that DID. A missing claim or a lookup that returns a different
     * DID fails with `HandleMismatch`.
     *
     * **Example** (Read the verified handle for an account)
     *
     * ```ts
     * import { Effect } from "effect";
     * import { Identity } from "@effect-atproto/core";
     *
     * const handleFor = (did: string) =>
     *   Identity.Resolver.use((resolver) =>
     *     resolver.resolveDid(did).pipe(Effect.map((account) => account.handle)),
     *   );
     * ```
     */
    readonly resolveDid: (
      did: string,
    ) => Effect.Effect<ResolvedIdentity, ResolutionError>;
  }
>()("effect-atproto/Identity/Resolver") {
  private static readonly make = (options: ResolverOptions) =>
    makeResolver(options);

  /**
   * Build a resolver with a supplied HTTP client and optional
   * {@link ResolverOptions}. By default, handle lookups fetch
   * `/.well-known/atproto-did` over HTTPS.
   *
   * **Details**
   *
   * The resolver fetches `did:plc` documents from `plc.directory` and
   * `did:web` documents from `/.well-known/did.json`. Supply a client
   * configured for the allowed network scope that surfaces redirects
   * as responses or errors. Fetch requests omit credentials and reject
   * redirects. HTTP failures retain the same status classification with
   * or without `HttpClient.filterStatusOk`.
   *
   * **Example** (Check a handle and DID pair from a provider)
   *
   * ```ts
   * import { Effect, Layer } from "effect";
   * import { FetchHttpClient } from "effect/http";
   * import { Identity } from "@effect-atproto/core";
   *
   * const checkPair = (handle: string, did: string) => {
   *   const layer = Identity.Resolver.layer({
   *     lookupHandle: (name) =>
   *       name === handle.toLowerCase() ? Effect.succeedSome(did) : Effect.succeedNone,
   *   }).pipe(Layer.provide(FetchHttpClient.layer));
   *
   *   return Identity.Resolver.use((resolver) =>
   *     resolver.resolveHandle(handle),
   *   ).pipe(Effect.provide(layer));
   * };
   * ```
   */
  static layer(options: ResolverOptions = {}) {
    return Layer.effect(Resolver, Resolver.make(options));
  }
}

const makeResolver = Effect.fnUntraced(function* (options: ResolverOptions) {
  const client = HttpClient.withScope(yield* HttpClient.HttpClient);

  const request = Effect.fnUntraced(
    function* <A>(
      identifier: string,
      url: string | URL,
      read: (
        response: HttpClientResponse.HttpClientResponse,
      ) => Effect.Effect<A, HttpClientError.HttpClientError>,
      {
        notFound,
        accept,
      }: {
        readonly notFound: "HandleNotFound" | "DocumentNotFound";
        readonly accept: string;
      },
    ) {
      const statusError = (status: number) =>
        new ResolutionError({
          identifier,
          reason:
            status === 404
              ? ResolutionReason[notFound]({ status })
              : ResolutionReason.Status({ status }),
        });

      const response = yield* client.get(url, { headers: { accept } }).pipe(
        Effect.mapError((cause) =>
          Predicate.isTagged(cause.reason, "StatusCodeError")
            ? statusError(cause.reason.response.status)
            : new ResolutionError({
                identifier,
                reason: ResolutionReason.Transport(),
                cause,
              }),
        ),
      );

      if (response.status < 200 || response.status >= 300)
        return yield* statusError(response.status);

      return yield* read(response).pipe(
        Effect.mapError(
          (cause) =>
            new ResolutionError({
              identifier,
              reason: ResolutionReason.InvalidResponse(),
              cause,
            }),
        ),
      );
    },
    Effect.scoped,
    (effect) =>
      Effect.provideService(effect, HttpClient.TracerPropagationEnabled, false),
    (effect) =>
      Effect.provideService(effect, FetchHttpClient.RequestInit, {
        credentials: "omit",
        redirect: "error",
      }),
  );

  const lookupHandle = Effect.fnUntraced(function* (input: string) {
    if (!isResolvableHandle(input, options.allowDevelopment ?? false)) {
      return yield* new ResolutionError({
        identifier: input,
        reason: ResolutionReason.InvalidHandle(),
      });
    }

    const handle = Text.toLowerCase(input);

    const did = options.lookupHandle
      ? yield* options.lookupHandle(handle)
      : yield* request(
          handle,
          `https://${handle}/.well-known/atproto-did`,
          (response) => response.text,
          { notFound: "HandleNotFound", accept: "text/plain" },
        ).pipe(Effect.map(Text.trim), Effect.asSome);

    if (Option.isNone(did)) {
      return yield* new ResolutionError({
        identifier: handle,
        reason: ResolutionReason.HandleNotFound({}),
      });
    }

    return { handle, did: did.value };
  });

  const resolveDidDocument = Effect.fn("Identity.resolveDidDocument")(
    function* (input: string) {
      const did = yield* decodeDid(input).pipe(
        Effect.mapError(
          (cause) =>
            new ResolutionError({
              identifier: input,
              reason: ResolutionReason.InvalidDid(),
              cause,
            }),
        ),
      );

      let url: string | URL;

      if (Text.startsWith(did, "did:plc:")) {
        if (!isPlcDid(did))
          return yield* new ResolutionError({
            identifier: did,
            reason: ResolutionReason.InvalidDid(),
          });
        url = `https://plc.directory/${encodeURIComponent(did)}`;
      } else if (isWebDid(did)) {
        const parsed = parseWebDid(did, options);

        if (Option.isNone(parsed))
          return yield* new ResolutionError({
            identifier: did,
            reason: ResolutionReason.InvalidDid(),
          });
        url = parsed.value.url;
      } else {
        return yield* new ResolutionError({
          identifier: did,
          reason: ResolutionReason.UnsupportedMethod(),
        });
      }

      const payload = yield* request(did, url, (response) => response.json, {
        notFound: "DocumentNotFound",
        accept: "application/did+ld+json, application/json",
      });

      const document = yield* decodeDocument(payload).pipe(
        Effect.mapError(
          (cause) =>
            new ResolutionError({
              identifier: did,
              reason: ResolutionReason.InvalidResponse(),
              cause,
            }),
        ),
      );

      if (document.id !== did) {
        return yield* new ResolutionError({
          identifier: did,
          reason: ResolutionReason.DocumentMismatch(),
        });
      }

      return document;
    },
  );

  const resolveHandleAt = Effect.fn("Identity.resolveHandle")(function* (
    input: string,
  ) {
    const { did, handle } = yield* lookupHandle(input);
    const document = yield* resolveDidDocument(did);

    if (claimedHandle(document) !== handle) {
      return yield* new ResolutionError({
        identifier: handle,
        reason: ResolutionReason.HandleMismatch(),
      });
    }

    return { did: document.id, handle, document };
  });

  const resolveDid = Effect.fn("Identity.resolveDid")(function* (did: string) {
    const document = yield* resolveDidDocument(did);
    const handle = claimedHandle(document);

    if (handle === undefined) {
      return yield* new ResolutionError({
        identifier: did,
        reason: ResolutionReason.HandleMismatch(),
      });
    }

    const binding = yield* lookupHandle(handle);

    if (binding.did !== did) {
      return yield* new ResolutionError({
        identifier: did,
        reason: ResolutionReason.HandleMismatch(),
      });
    }

    return { did: document.id, handle, document };
  });

  return Resolver.of({
    resolveDid,
    resolveDidDocument,
    resolveHandle: resolveHandleAt,
  });
});
