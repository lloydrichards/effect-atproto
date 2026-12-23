import { OAuthError } from "@atproto/oauth-provider/errors";
import { oauthMiddleware } from "@atproto/oauth-provider/middleware";
import {
  AccessTokenMode,
  JoseKey,
  OAuthProvider,
} from "@atproto/oauth-provider/provider";
import { atprotoLoopbackClientMetadata } from "@atproto/oauth-types";
import { XrpcServer, Identity, type Syntax } from "effect-atproto";
import { CreatePostScope, PostWriteScope } from "@repo/domain/Post";
import {
  Array as Arr,
  Data,
  Effect,
  Layer,
  Predicate,
  Schema,
  Redacted,
  String as Text,
} from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { createServer } from "node:http";
import { localOAuthStore } from "./OAuthStore.js";

const localHost = "127.0.0.1";
const IdentityApi = XrpcServer.group("local-identity", Identity.resolveHandle);

interface OAuthConfig {
  readonly resourcePort: number;
  readonly issuerPort: number;
  readonly clientOrigin: string;
  readonly handle: Syntax.Handle;
  readonly password: Redacted.Redacted;
  readonly signingKey: string;
}

const isOAuthError = Schema.is(Schema.instanceOf(OAuthError));

class LocalOAuthError extends Data.TaggedError("LocalOAuthError")<{
  readonly cause: unknown;
}> {}

/**
 * Derive the identity for a loopback PDS that hosts exactly one test account.
 */
export const localIdentity = (port: number) => ({
  did: `did:web:localhost%3A${port}` as const,
  origin: `http://localhost:${port}`,
});

function issuerFetch(origin: string, issuer: string): typeof fetch {
  const requireLocalEndpoint = (input: string | URL) => {
    const target = new URL(input);

    if (target.origin !== origin && target.origin !== issuer)
      throw new OAuthError(
        "invalid_request",
        "The local issuer can fetch only its own endpoints.",
        400,
      );
  };

  return Object.assign(
    (input: string | Request | URL, init?: RequestInit) => {
      requireLocalEndpoint(
        Predicate.hasProperty(input, "url") ? input.url : input,
      );

      return fetch(input, { ...init, redirect: "error" });
    },
    {
      preconnect: ((url, options) => {
        requireLocalEndpoint(url);
        fetch.preconnect(url, options);
      }) satisfies typeof fetch.preconnect,
    },
  );
}

const loopbackMetadata = (clientOrigin: string) => (id: string) => {
  const metadata = atprotoLoopbackClientMetadata(id);

  if (
    metadata.redirect_uris.length !== 1 ||
    metadata.redirect_uris[0] !== clientOrigin + "/" ||
    (metadata.scope !== "atproto " + PostWriteScope &&
      metadata.scope !== "atproto " + CreatePostScope)
  )
    throw new OAuthError(
      "invalid_client",
      "Expected the local demo client.",
      400,
    );

  return metadata;
};

function listenForOAuth(
  port: number,
  middleware: ReturnType<typeof oauthMiddleware>,
) {
  const cookiePrefix = "pds-" + port + "-";
  const deviceCookie = /^(dev-id|ses-id)=/;

  return Effect.acquireRelease(
    Effect.callback<ReturnType<typeof createServer>, LocalOAuthError>(
      (resume) => {
        const listener = createServer((req, res) => {
          // Browsers share cookies across localhost ports. Give each issuer
          // its own device cookies while keeping the provider's internal names.
          const cookies = req.headers.cookie;

          if (cookies) {
            req.headers.cookie = Arr.join(
              Arr.flatMap(Text.split(cookies, ";"), (raw) => {
                const cookie = Text.trim(raw);

                if (Text.startsWith(cookie, cookiePrefix))
                  return [Text.slice(cookie, cookiePrefix.length)];

                return deviceCookie.test(cookie) ? [] : [cookie];
              }),
              "; ",
            );
          }

          const setHeader = res.setHeader.bind(res);

          res.setHeader = (name, value) => {
            if (Text.toLowerCase(name) !== "set-cookie")
              return setHeader(name, value);

            const setCookies = Arr.isArray(value) ? value : [String(value)];

            return setHeader(
              name,
              Arr.map(setCookies, (headerValue) => {
                const cookie = String(headerValue);

                return deviceCookie.test(cookie)
                  ? cookiePrefix + cookie
                  : cookie;
              }),
            );
          };

          return middleware(req, res);
        });

        const onError = (cause: unknown) =>
          resume(Effect.fail(new LocalOAuthError({ cause })));

        listener.once("error", onError);
        listener.listen(port, localHost, () => {
          listener.removeListener("error", onError);
          resume(Effect.succeed(listener));
        });
      },
    ),
    (listener) =>
      Effect.callback((resume) => {
        listener.close(() => resume(Effect.void));
        listener.closeAllConnections();
      }),
  );
}

const oauthFailure = (cause: unknown) => new LocalOAuthError({ cause });

function identityRoutes(config: OAuthConfig, issuer: string) {
  const { did, origin } = localIdentity(config.resourcePort);

  const handlers = XrpcServer.handlers(IdentityApi, (builder) =>
    builder.handle(
      Identity.resolveHandle,
      ({ params }) =>
        Text.toLowerCase(params.handle) === config.handle
          ? Effect.succeed({ did })
          : Effect.fail(XrpcServer.error("HandleNotFound")),
      { errorStatus: { HandleNotFound: 400 } },
    ),
  );

  return Layer.mergeAll(
    XrpcServer.layer(IdentityApi).pipe(Layer.provide(handlers)),
    HttpRouter.add(
      "GET",
      "/.well-known/did.json",
      HttpServerResponse.jsonUnsafe({
        "@context": [
          "https://www.w3.org/ns/did/v1",
          "https://w3id.org/security/multikey/v1",
        ],
        id: did,
        alsoKnownAs: ["at://" + config.handle],
        verificationMethod: [
          {
            id: did + "#atproto",
            type: "Multikey",
            controller: did,
            publicKeyMultibase: Text.slice(
              config.signingKey,
              "did:key:".length,
            ),
          },
        ],
        service: [
          {
            id: "#atproto_pds",
            type: "AtprotoPersonalDataServer",
            serviceEndpoint: origin,
          },
        ],
      }),
    ),
    HttpRouter.add(
      "GET",
      "/.well-known/oauth-protected-resource",
      HttpServerResponse.jsonUnsafe({
        resource: origin,
        authorization_servers: [issuer],
        scopes_supported: ["atproto", CreatePostScope, PostWriteScope],
        bearer_methods_supported: ["header"],
      }),
    ),
  );
}

/**
 * Start the issuer in the PDS scope and supply identity routes and a verifier.
 */
export const localOAuth = Effect.fn("Pds.localOAuth")(function* (
  config: OAuthConfig,
) {
  const { did, origin } = localIdentity(config.resourcePort);
  const issuer = `http://localhost:${config.issuerPort}`;

  const account = {
    did,
    pds: did,
    handle: config.handle,
    deactivated: false,
  };

  const [key, passwordHash] = yield* Effect.all(
    [
      Effect.tryPromise({
        try: () => JoseKey.generate(["ES256"], "local-oauth"),
        catch: oauthFailure,
      }),
      Effect.tryPromise({
        try: () => Bun.password.hash(Redacted.value(config.password)),
        catch: oauthFailure,
      }),
    ],
    { concurrency: 2 },
  );

  const provider = new OAuthProvider({
    issuer,
    keyset: [key],
    store: localOAuthStore(account, passwordHash),
    allowHttp: true,
    safeFetch: issuerFetch(origin, issuer),
    accessTokenMode: AccessTokenMode.stateful,
    metadata: { protected_resources: [origin] },
    cookie: { age: null },
    loopbackMetadata: loopbackMetadata(config.clientOrigin),
  });

  const server = yield* listenForOAuth(
    config.issuerPort,
    oauthMiddleware(provider),
  );

  yield* Effect.logInfo("Local OAuth issuer started").pipe(
    Effect.annotateLogs({
      issuer,
      port: server.address(),
      handle: config.handle,
    }),
  );

  const routes = identityRoutes(config, issuer);

  const verifier = Layer.succeed(XrpcServer.AccountVerifier, {
    verify: Effect.fn("Pds.verifyOAuth")(function* ({
      method,
      target,
      headers,
    }: XrpcServer.AccountRequest) {
      const nonce = provider.nextDpopNonce();

      if (!nonce) return yield* new XrpcServer.AccountVerifierUnavailable({});

      const authorization = headers["authorization"];

      if (!authorization)
        return yield* new XrpcServer.AccountChallenge({
          reason: "MissingCredentials",
          nonce,
        });

      if (!Text.startsWith(authorization, "DPoP "))
        return yield* new XrpcServer.AccountChallenge({
          reason: "InvalidToken",
          nonce,
        });

      const url = URL.parse(target, origin);

      if (url?.origin !== origin)
        return yield* new XrpcServer.AccountVerifierUnavailable({ nonce });

      const token = yield* Effect.tryPromise({
        try: () =>
          provider.authenticateRequest(
            method,
            url,
            { ...headers },
            {
              audience: [did],
              scope: ["atproto"],
            },
          ),
        catch: (cause) =>
          isOAuthError(cause)
            ? new XrpcServer.AccountChallenge({
                reason:
                  cause.error === "use_dpop_nonce"
                    ? "NonceRequired"
                    : "InvalidToken",
                nonce,
              })
            : new XrpcServer.AccountVerifierUnavailable({ nonce, cause }),
      }).pipe(
        Effect.tapError((failure) =>
          Predicate.isTagged(failure, "XrpcAccountChallenge") &&
          failure.reason === "NonceRequired"
            ? Effect.annotateCurrentSpan(
                "atproto.auth.challenge",
                "nonce_required",
              )
            : Effect.void,
        ),
      );

      if (token.sub !== did)
        return yield* new XrpcServer.AccountChallenge({
          reason: "InvalidToken",
          nonce,
        });

      const scopes = token.scope
        ? Text.split(token.scope, " ")
        : Arr.empty<string>();

      return { account: { did, scopes }, nonce };
    }),
  });

  return { routes, verifier };
});
