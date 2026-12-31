// https://atproto.com/specs/oauth and RFC 9449 §9. Use the official session
// for proof generation and replay. The grant, issuer metadata and PDS replies are fixtures.
import assert from "node:assert/strict";
import { it } from "node:test";
import { sha256 } from "@atproto/crypto";
import { JoseKey } from "@atproto/jwk-jose";
import {
  OAuthClient,
  buildAtprotoLoopbackClientMetadata,
} from "@atproto/oauth-client";
import { Effect, Predicate, Result, Schema } from "effect";
import { Xrpc } from "effect-atproto";
import { Sessions, SessionId, RestoreError } from "effect-atproto/oauth";

const origin = "https://pds.example.com";
const sub = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";

const publish = Xrpc.procedure("com.example.note.publish", {
  input: Xrpc.json(Schema.Struct({ text: Schema.String })),
  output: Xrpc.json(Schema.Struct({ ok: Schema.Boolean })),
});

const routing = {
  proxy: { did: "did:web:notes.example.com", service: "note_service" },
  labelers: [{ did: "did:web:moderation.example.com", redact: true }],
};

const issuer = "https://issuer.example.com";

const metadata = {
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

const dpopKey = await JoseKey.generate(["ES256"]);

const id = SessionId.make("fixture-grant");

/**
 * @template A
 * @param {() => Promise<A>} start
 * @returns {Effect.Effect<A, RestoreError>}
 */
const official = (start) =>
  Effect.callback((resume) => {
    void start().then(
      (value) => resume(Effect.succeed(value)),
      () => resume(Effect.fail(new RestoreError({ reason: "unavailable" }))),
    );
  });

function provider(response, attempts) {
  const grant = {
    dpopKey,
    authMethod: { method: "none" },
    tokenSet: {
      sub,
      aud: origin,
      iss: issuer,
      scope: "atproto",
      token_type: "DPoP",
      access_token: "fixture",
    },
  };

  const oauth = new OAuthClient({
    clientMetadata: buildAtprotoLoopbackClientMetadata({
      redirect_uris: ["http://127.0.0.1:8888/callback"],
      scope: "atproto",
    }),
    handleResolver: "https://handles.example.com",
    stateStore: new Map(),
    sessionStore: new Map([[sub, grant]]),
    runtimeImplementation: {
      digest: (bytes, { name }) => {
        assert.equal(name, "sha256");

        return sha256(bytes);
      },
    },
    safeFetch: (input, init) => {
      const request = new Request(input, init);

      return request.text().then((body) => {
        if (
          request.url ===
          issuer + "/.well-known/oauth-authorization-server"
        ) {
          assert.equal(request.headers.has("authorization"), false);
          assert.equal(request.headers.has("dpop"), false);
          assert.equal(request.redirect, "error");

          return Response.json(metadata);
        }

        return dpopKey
          .verifyJwt(request.headers.get("dpop"), {
            typ: "dpop+jwt",
            requiredClaims: ["jti", "ath"],
          })
          .then(({ payload }) => {
            attempts.push({ request, body, payload });

            return attempts.length === 1
              ? new Response(null, {
                  status: 401,
                  headers: {
                    "WWW-Authenticate": 'DPoP error="use_dpop_nonce"',
                    "DPoP-Nonce": "challenge",
                  },
                })
              : response;
          });
      });
    },
  });

  return Sessions.layer(
    Effect.succeed({
      beginLogin: () => Effect.die("unexpected login"),
      completeLogin: () => Effect.die("unexpected callback"),
      signOut: () => Effect.die("unexpected logout"),
      restore: Effect.fnUntraced(function* (selected) {
        assert.equal(selected, id);

        const session = yield* official(() => oauth.restore(sub));

        const info = yield* official(() => session.getTokenInfo());

        return {
          did: info.sub,
          origin: info.aud,
          scope: info.scope,
          send: (url, init) => official(() => session.fetchHandler(url, init)),
        };
      }),
    }),
  );
}

const cases = [
  {
    name: "accepts a fresh nonce",
    response: Response.json(
      { ok: true },
      { headers: { "DPoP-Nonce": "next" } },
    ),
  },
  {
    name: "rejects a missing nonce",
    response: Response.json({ ok: true }),
    failure: "MissingNonce",
  },
  {
    name: "rejects a redirect",
    response: Response.redirect("https://other.example.com", 307),
    failure: "Redirect",
  },
];

for (const { name, response, failure } of cases) {
  void it("preserves routing on a nonce challenge and " + name, () => {
    const attempts = [];

    return Effect.runPromise(
      Sessions.use((sessions) => sessions.restore(id)).pipe(
        Effect.flatMap(({ client }) =>
          Effect.result(
            client.procedure(publish, {
              input: { text: "hello" },
              routing,
            }),
          ),
        ),
        Effect.provide(provider(response, attempts)),
      ),
    ).then((result) => {
      assert.equal(attempts.length, 2);

      if (failure) {
        assert.ok(Result.isFailure(result));
        assert.ok(
          Predicate.isTagged(result.failure, "XrpcSessionTransportError"),
        );
        assert.equal(result.failure.reason._tag, failure);
      } else {
        assert.ok(Result.isSuccess(result));
        assert.deepEqual(result.success, { ok: true });
      }

      const initial = verifyAttempt(attempts[0], undefined);
      const retry = verifyAttempt(attempts[1], "challenge");

      assert.notEqual(initial, retry);
    });
  });
}

function verifyAttempt({ request, body, payload }, nonce) {
  assert.equal(request.url, origin + "/xrpc/" + publish.nsid);
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert.equal(request.headers.get("authorization"), "DPoP fixture");
  assert.equal(
    request.headers.get("atproto-proxy"),
    "did:web:notes.example.com#note_service",
  );
  assert.equal(
    request.headers.get("atproto-accept-labelers"),
    "did:web:moderation.example.com;redact",
  );
  assert.equal(body, '{"text":"hello"}');

  assert.equal(payload.htu, request.url);
  assert.equal(payload.htm, "POST");
  assert.equal(payload.nonce, nonce);

  return payload.jti;
}
