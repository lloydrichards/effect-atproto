import assert from "node:assert/strict";
import {
  buildAtprotoLoopbackClientMetadata,
  JoseKey,
  type Fetch,
} from "@atproto/oauth-client-node";
import { Effect, Layer, Option, Redacted, Result, Schema } from "effect";
import { Syntax } from "effect-atproto";
import { Sessions, SessionId } from "effect-atproto/oauth";
import { Store, layer } from "effect-atproto/oauth/node";

const issuer = "https://issuer.example.com";
const audience = "https://pds.example.com";
const did = Syntax.Did.make("did:plc:aaaaaaaaaaaaaaaaaaaaaaaa");

const clientMetadata = buildAtprotoLoopbackClientMetadata({
  redirect_uris: ["http://127.0.0.1:8888/callback"],
  scope: "atproto",
});

const key = await JoseKey.generate(["ES256"]);

const grant = Schema.encodeResult(Schema.fromJsonString(Schema.Unknown))({
  authMethod: { method: "none" },
  dpopJwk: key.privateJwk,
  tokenSet: {
    sub: did,
    iss: issuer,
    aud: audience,
    scope: "atproto",
    token_type: "DPoP",
    access_token: "fixture",
  },
});

assert.ok(Result.isSuccess(grant));

const encoded = Redacted.make(grant.success);

const unexpected = () => Effect.die("Unexpected write");

const store = Layer.succeed(
  Store,
  Store.of({
    saveAttempt: unexpected,
    loadAttempt: unexpected,
    claimAttempt: unexpected,
    create: unexpected,
    compareAndSet: unexpected,
    read: () =>
      Effect.succeedSome({
        did,
        issuer,
        audience,
        client: clientMetadata.client_id,
        version: 1,
        endpoint: issuer + "/token",
        phase: "ready" as const,
        grant: Option.some(encoded),
      }),
  }),
);

export const metadata = {
  issuer,
  authorization_endpoint: issuer + "/authorize",
  token_endpoint: issuer + "/token",
  pushed_authorization_request_endpoint: issuer + "/par",
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  scopes_supported: ["atproto"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
  dpop_signing_alg_values_supported: ["ES256"],
  authorization_response_iss_parameter_supported: true,
  client_id_metadata_document_supported: true,
  require_pushed_authorization_requests: true,
};

export const live = (safeFetch: Fetch) =>
  layer({ clientMetadata, safeFetch }).pipe(Layer.provide(store));

export const probe = Effect.gen(function* () {
  const account = yield* Sessions.use((sessions) =>
    sessions.restore(SessionId.make("grant")),
  );

  assert.equal(account.did, did);
  assert.equal(account.origin, audience);
});
