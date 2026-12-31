// https://atproto.com/specs/oauth and RFC 9449 §9. Only the issuer and PDS are simulated.
import assert from "node:assert/strict";
import { audience, did, key, live, metadata, publish } from "./node.mts";

const { issuer } = metadata;
const discovery = issuer + "/.well-known/oauth-authorization-server";
export const proofs = [];

export const sessions = live((input, init) => {
  const request = new Request(input, init);

  return request.text().then((body) => {
    assert.equal(request.redirect, "error");

    if (request.url === discovery) {
      assert.equal(request.headers.has("authorization"), false);
      assert.equal(request.headers.has("dpop"), false);

      return Response.json(metadata);
    }

    assert.equal(request.url, audience + "/xrpc/" + publish.nsid);
    assert.equal(request.method, "POST");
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

    return key
      .verifyJwt(request.headers.get("dpop"), {
        typ: "dpop+jwt",
        requiredClaims: ["jti", "ath"],
      })
      .then(({ payload }) => {
        assert.equal(payload.htu, request.url);
        assert.equal(payload.htm, request.method);
        assert.equal(
          payload.nonce,
          proofs.length === 0 ? undefined : "challenge",
        );
        proofs.push(payload.jti);

        if (proofs.length === 1)
          return new Response(null, {
            status: 401,
            headers: {
              "WWW-Authenticate": 'DPoP error="use_dpop_nonce"',
              "DPoP-Nonce": "challenge",
            },
          });

        return Response.json(
          { ok: true },
          { headers: { "DPoP-Nonce": "next" } },
        );
      });
  });
});

export const callback = "http://127.0.0.1:8888/callback";

let state;
let pds = audience;
export let refreshes = 0;
export const writes = [];

export const authorize = (location) => {
  const url = new URL(location);
  assert.equal(url.origin + url.pathname, metadata.authorization_endpoint);
  assert.equal(
    url.searchParams.get("request_uri"),
    "urn:ietf:params:oauth:request_uri:fixture",
  );
  assert.ok(state);

  return (
    callback +
    "#" +
    new URLSearchParams({ code: "fixture", state, iss: issuer })
  );
};

export const respond = (route) => {
  const request = route.request();
  const url = new URL(request.url());

  const reply = (json) =>
    route.fulfill({
      json,
      headers: {
        "DPoP-Nonce": "fixture",
        "Access-Control-Expose-Headers": "DPoP-Nonce",
      },
    });

  if (url.origin === new URL(callback).origin) {
    if (url.pathname === "/browser.js")
      return route.fulfill({
        path: "../oauth-browser/browser.js",
        contentType: "text/javascript",
      });

    return route.fulfill({ contentType: "text/html", body: "<html></html>" });
  }

  if (
    url.href ===
    "https://resolver.example.com/xrpc/com.atproto.identity.resolveHandle?handle=alice.example.com"
  )
    return reply({ did });

  if (url.href === audience + "/.well-known/did.json")
    return reply({
      id: did,
      alsoKnownAs: ["at://alice.example.com"],
      service: [
        {
          id: "#atproto_pds",
          type: "AtprotoPersonalDataServer",
          serviceEndpoint: pds,
        },
      ],
    });

  if (url.href === pds + "/.well-known/oauth-protected-resource")
    return reply({ resource: pds, authorization_servers: [issuer] });

  if (url.href === discovery) return reply(metadata);

  if (url.href === metadata.pushed_authorization_request_endpoint) {
    state = new URLSearchParams(request.postData()).get("state");

    return reply({
      request_uri: "urn:ietf:params:oauth:request_uri:fixture",
      expires_in: 60,
    });
  }

  if (url.href === metadata.token_endpoint) {
    if (new URLSearchParams(request.postData()).has("refresh_token"))
      refreshes++;

    return reply({
      sub: did,
      access_token: "fixture",
      refresh_token: "refresh",
      token_type: "DPoP",
      scope: "atproto",
      expires_in: 3600,
    });
  }

  if (url.pathname === "/xrpc/" + publish.nsid) {
    writes.push(url.href);
    const challenge = writes.length === 1 ? "use_dpop_nonce" : "invalid_token";

    if (challenge === "invalid_token") pds = "https://moved.example.com";

    return route.fulfill({
      status: 401,
      headers: {
        "WWW-Authenticate": `DPoP error="${challenge}"`,
        "DPoP-Nonce": "challenge",
        "Access-Control-Expose-Headers": "WWW-Authenticate, DPoP-Nonce",
      },
    });
  }

  return route.abort();
};
