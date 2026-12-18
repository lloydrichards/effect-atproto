/**
 * Validate AT Protocol identifiers and resolve account handles and DID documents.
 * Use {@link Resolver} to verify the link between a handle and its DID.
 */
import {
  Array as Arr,
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Schema,
  String as Text,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  type HttpClientError,
  type HttpClientResponse,
} from "effect/http";

/**
 * AT Protocol handle syntax. Accepts ASCII case variants and retains the input
 * spelling. Reserved domains are checked during resolution.
 */
export const Handle = Schema.TemplateLiteral([
  Schema.String,
  ".",
  Schema.String,
]).check(
  Schema.isMaxLength(253),
  Schema.isPattern(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i,
  ),
);

/**
 * A syntactically valid {@link Handle}.
 */
export type Handle = typeof Handle.Type;

/**
 * Case-sensitive DID syntax for AT Protocol. Use {@link Resolver} to check
 * method support and resolve an identifier to a document.
 */
export const Did = Schema.TemplateLiteral([
  "did:",
  Schema.String,
  ":",
  Schema.String,
]).check(
  Schema.isMaxLength(2048),
  Schema.isPattern(/^did:[a-z]+:[a-zA-Z0-9._:%-]*[a-zA-Z0-9._-]$/),
);

/**
 * A syntactically valid {@link Did}.
 */
export type Did = typeof Did.Type;

/**
 * Decode the DID document fields used for AT Protocol account discovery.
 * {@link Resolver} checks the `id` against the requested DID after decoding.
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
 * The account discovery fields decoded from a {@link DidDocument}.
 */
export type DidDocument = typeof DidDocument.Type;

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
 * Extract account-controlled `#atproto` Multikey candidates in document
 * order. Each candidate is a `did:key`. Validate curve and key bytes before
 * using a candidate to verify a signature.
 */
export const signingKeys = (document: DidDocument): ReadonlyArray<string> => {
  const keys: Array<string> = [];

  for (const entry of document.verificationMethod ?? []) {
    const decoded = decodeMultikey(entry);

    if (Option.isNone(decoded)) continue;

    const { id, controller, publicKeyMultibase } = decoded.value;

    if (
      controller === document.id &&
      (id === "#atproto" || id === `${document.id}#atproto`)
    )
      keys.push(`did:key:${publicKeyMultibase}`);
  }

  return keys;
};

/**
 * An identity lookup failed. Inspect `reason` and the applicable `status` or
 * underlying `cause` to distinguish missing data from transport and binding failures.
 */
export class ResolutionError extends Data.TaggedError(
  "IdentityResolutionError",
)<{
  readonly identifier: string;
  readonly reason:
    | "invalid-handle"
    | "invalid-did"
    | "unsupported-method"
    | "handle-not-found"
    | "document-not-found"
    | "transport"
    | "status"
    | "invalid-response"
    | "document-mismatch"
    | "handle-mismatch";
  readonly status?: number;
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
 * Parse a hostname-level `did:web` and derive its DID document URL. Opt in to
 * development to allow `.test` hostnames and HTTP `localhost` with an optional
 * percent-encoded port.
 */
export function parseWebDid(
  input: string,
  options: { readonly allowDevelopment?: boolean } = {},
): { readonly did: `did:web:${string}`; readonly url: URL } | undefined {
  if (!isWebDid(input)) return undefined;
  const host = Text.slice(input, "did:web:".length);
  const allowDevelopment = options.allowDevelopment ?? false;

  if (allowDevelopment && /^localhost(?:%3A[0-9]{1,5})?$/.test(host)) {
    const url = URL.parse(
      `http://${Text.replace(host, "%3A", ":")}/.well-known/did.json`,
    );

    return url === null ? undefined : { did: input, url };
  }

  if (!isResolvableHandle(host, allowDevelopment)) return undefined;
  const url = URL.parse(`https://${host}/.well-known/did.json`);

  return url === null ? undefined : { did: input, url };
}

/**
 * Read the first AT Protocol PDS service as an HTTPS origin. Development mode
 * also accepts HTTP `localhost`.
 */
export function pdsOrigin(
  document: DidDocument,
  options: { readonly allowDevelopment?: boolean } = {},
): string | undefined {
  const service = Arr.findFirst(
    document.service ?? [],
    ({ id, type }) =>
      type === "AtprotoPersonalDataServer" &&
      (id === "#atproto_pds" || id === `${document.id}#atproto_pds`),
  );

  const parsed = Option.flatMap(service, ({ serviceEndpoint }) =>
    decodeUrl(serviceEndpoint),
  );

  if (Option.isNone(parsed)) return undefined;
  const url = parsed.value;

  if (url.href !== `${url.origin}/`) return undefined;

  const developmentOrigin =
    options.allowDevelopment &&
    url.protocol === "http:" &&
    url.hostname === "localhost";

  return url.protocol === "https:" || developmentOrigin
    ? url.origin
    : undefined;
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
 * An account DID and its verified, normalized handle, with its resolved document.
 */
export interface ResolvedIdentity {
  readonly did: Did;
  readonly handle: Handle;
  readonly document: DidDocument;
}

/**
 * Configure an identity resolver's development mode or supply a handle lookup
 * backed by an XRPC provider or DNS.
 */
export interface ResolverOptions {
  /**
   * Allow `.test` names and resolve HTTP `did:web:localhost` identifiers.
   */
  readonly allowDevelopment?: boolean;
  /**
   * Resolve a normalized handle to a DID. Return `undefined` for a missing
   * handle. The resolver checks the result against the DID document.
   */
  readonly lookupHandle?: (
    handle: Handle,
  ) => Effect.Effect<string | undefined, ResolutionError>;
}

/**
 * Resolve AT Protocol identity over a caller-supplied HTTP transport. Supply a
 * client configured for outbound requests to the appropriate network scope.
 */
export class Resolver extends Context.Service<
  Resolver,
  {
    /**
     * Fetch a DID document and confirm its ID. Handles in the document are claims.
     */
    readonly resolveDidDocument: (
      did: string,
    ) => Effect.Effect<DidDocument, ResolutionError>;
    /**
     * Resolve a handle and confirm the DID document claims it.
     */
    readonly resolveHandle: (
      handle: string,
    ) => Effect.Effect<ResolvedIdentity, ResolutionError>;
    /**
     * Resolve a DID and check that its first claimed handle resolves back to it.
     */
    readonly resolveDid: (
      did: string,
    ) => Effect.Effect<ResolvedIdentity, ResolutionError>;
  }
>()("effect-atproto/Identity/Resolver") {
  /**
   * Resolve `did:plc` with `plc.directory` and hostname-level `did:web` with
   * `/.well-known/did.json`. The default handle lookup uses HTTPS well-known
   * resolution. Provide an HTTP client that surfaces redirects as responses or
   * errors. Fetch-based clients run with redirects and credentials disabled.
   */
  static layer(options: ResolverOptions = {}) {
    return Layer.effect(Resolver, makeResolver(options));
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
      notFound: "handle-not-found" | "document-not-found",
      accept: string,
    ) {
      const response = yield* client
        .get(url, { headers: { accept } })
        .pipe(
          Effect.mapError(
            (cause) =>
              new ResolutionError({ identifier, reason: "transport", cause }),
          ),
        );

      if (response.status < 200 || response.status >= 300) {
        return yield* new ResolutionError({
          identifier,
          reason: response.status === 404 ? notFound : "status",
          status: response.status,
        });
      }

      return yield* read(response).pipe(
        Effect.mapError(
          (cause) =>
            new ResolutionError({
              identifier,
              reason: "invalid-response",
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
        reason: "invalid-handle",
      });
    }

    const handle = Text.toLowerCase(input);

    const did = options.lookupHandle
      ? yield* options.lookupHandle(handle)
      : yield* request(
          handle,
          `https://${handle}/.well-known/atproto-did`,
          (response) => response.text,
          "handle-not-found",
          "text/plain",
        ).pipe(Effect.map(Text.trim));

    if (did === undefined) {
      return yield* new ResolutionError({
        identifier: handle,
        reason: "handle-not-found",
      });
    }

    return { handle, did };
  });

  const resolveDidDocument = Effect.fn("Identity.resolveDidDocument")(
    function* (input: string) {
      const did = yield* decodeDid(input).pipe(
        Effect.mapError(
          (cause) =>
            new ResolutionError({
              identifier: input,
              reason: "invalid-did",
              cause,
            }),
        ),
      );

      let url: string | URL;

      if (Text.startsWith(did, "did:plc:")) {
        if (!isPlcDid(did))
          return yield* new ResolutionError({
            identifier: did,
            reason: "invalid-did",
          });
        url = `https://plc.directory/${encodeURIComponent(did)}`;
      } else if (isWebDid(did)) {
        const parsed = parseWebDid(did, options);

        if (!parsed)
          return yield* new ResolutionError({
            identifier: did,
            reason: "invalid-did",
          });
        url = parsed.url;
      } else {
        return yield* new ResolutionError({
          identifier: did,
          reason: "unsupported-method",
        });
      }

      const payload = yield* request(
        did,
        url,
        (response) => response.json,
        "document-not-found",
        "application/did+ld+json, application/json",
      );

      const document = yield* decodeDocument(payload).pipe(
        Effect.mapError(
          (cause) =>
            new ResolutionError({
              identifier: did,
              reason: "invalid-response",
              cause,
            }),
        ),
      );

      if (document.id !== did) {
        return yield* new ResolutionError({
          identifier: did,
          reason: "document-mismatch",
        });
      }

      return document;
    },
  );

  const resolveHandle = Effect.fn("Identity.resolveHandle")(function* (
    input: string,
  ) {
    const { did, handle } = yield* lookupHandle(input);
    const document = yield* resolveDidDocument(did);

    if (claimedHandle(document) !== handle) {
      return yield* new ResolutionError({
        identifier: handle,
        reason: "handle-mismatch",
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
        reason: "handle-mismatch",
      });
    }

    const binding = yield* lookupHandle(handle);

    if (binding.did !== did) {
      return yield* new ResolutionError({
        identifier: did,
        reason: "handle-mismatch",
      });
    }

    return { did: document.id, handle, document };
  });

  return Resolver.of({ resolveDid, resolveDidDocument, resolveHandle });
});
