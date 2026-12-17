import { ok, strictEqual } from "node:assert/strict";
import { Cause, Effect, Exit, Option, Stream, String as Text } from "effect";
import {
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { directClient, generatedClient } from "./clients.js";
import {
  type AttemptClient,
  expiredChallenge,
  fakeOAuth,
  nonceChallenge,
  proofHeader,
  rejectedBeforeHandler,
  type TokenPair,
  type TokenSaveFailed,
} from "./fake-oauth.js";

export const appView = "https://view.example.test";
export const pds = "https://pds.example.test";
export const tokenEndpoint = "https://issuer.example.test/oauth/token";
export const service = "did:web:labels.example.test#atproto_labeler";
const did = "did:web:account.example.test";
export const initial = {
  access_token: "fake-access-0",
  refresh_token: "fake-refresh-0",
};
const labelQuery = { uriPatterns: [`at://${did}/*`], limit: 50 };
export const labelPage = { labels: [] };
const handle = { handle: "account.example.test" };
export const collection = "example.test.record";
const record = {
  repo: did,
  collection,
  record: { $type: collection, value: "fixture" },
};
export const bytes = new Uint8Array([0, 255, 128, 10]);
export const blobReply = {
  blob: {
    $type: "blob",
    ref: { $link: "fixture-cid" },
    mimeType: "image/png",
    size: bytes.length,
  },
};

export type Side = "direct" | "generated";

export function operations(side: Side) {
  return {
    labels: Effect.fnUntraced(function* (http: AttemptClient, origin: string) {
      if (side === "direct")
        return yield* directClient(http, origin).queryLabels(labelQuery);
      const client = yield* generatedClient(http, origin);
      return yield* client.queryLabels({ query: labelQuery });
    }),
    update: Effect.fnUntraced(function* (http: AttemptClient, origin: string) {
      if (side === "direct")
        return yield* directClient(http, origin).updateHandle(handle);
      const client = yield* generatedClient(http, origin);
      return yield* client.updateHandle({ payload: handle });
    }),
    create: Effect.fnUntraced(function* (http: AttemptClient, origin: string) {
      if (side === "direct")
        return yield* directClient(http, origin).createRecord(record);
      const client = yield* generatedClient(http, origin);
      return yield* client.createRecord({ payload: record });
    }),
    upload: (freshBody: () => Stream.Stream<Uint8Array>) =>
      Effect.fnUntraced(function* (http: AttemptClient, origin: string) {
        const body = yield* Effect.sync(freshBody);
        if (side === "direct")
          return yield* directClient(http, origin).uploadBlob(
            body,
            "image/png",
          );
        const client = yield* generatedClient(http, origin);
        return yield* client.uploadBlob({
          headers: { "content-type": "image/png" },
          payload: body,
        });
      }),
  };
}

interface Call {
  readonly url: URL;
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly body: Uint8Array;
  readonly signal: AbortSignal;
}

type PdsHandler = (
  call: Call,
) => Effect.Effect<Response, HttpClientError.HttpClientError>;

interface FixtureOptions {
  readonly rejectRefresh?: boolean;
  readonly issuer?: (
    call: Call,
    rotate: Effect.Effect<Response>,
  ) => Effect.Effect<Response, HttpClientError.HttpClientError>;
  readonly saveRotated?: (
    next: TokenPair,
  ) => Effect.Effect<void, TokenSaveFailed>;
  readonly omitResourceNonce?: boolean;
  readonly omitIssuerNonce?: boolean;
}

function withDefaultNonce(
  response: Response,
  fallback: string,
  omit?: boolean,
) {
  if (!omit && !response.headers.has("dpop-nonce"))
    response.headers.set("dpop-nonce", fallback);
  return response;
}

function checkedProof({ url, request }: Call) {
  const proof = request.headers[proofHeader];
  ok(
    proof !== undefined &&
      Text.endsWith(proof, ` ${request.method} ${url.origin}${url.pathname}`),
  );
  return proof;
}

const readUpload = Effect.fnUntraced(function* <E>(
  request: HttpClientRequest.HttpClientRequest,
  stream: Stream.Stream<Uint8Array, E>,
) {
  const buffer = yield* Stream.mkArrayBuffer(stream).pipe(
    Effect.mapError(
      (cause) =>
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.EncodeError({ request, cause }),
        }),
    ),
  );
  return new Uint8Array(buffer);
});

export const fixture = Effect.fnUntraced(function* (
  resource: PdsHandler,
  options: FixtureOptions = {},
) {
  const pdsCalls: Array<Call> = [];
  const publicCalls: Array<Call> = [];
  const grants: Array<string> = [];
  const tokenCalls: Array<Call> = [];
  const seenProofs = new Set<string>();
  const http = HttpClient.make(
    Effect.fnUntraced(function* (request, url, signal) {
      const body = request.body;
      let sent = new Uint8Array();
      if (body._tag === "Stream") {
        sent = yield* readUpload(request, body.stream);
      } else if (body._tag === "Uint8Array") {
        sent = new Uint8Array(body.body);
      }
      const call = { url, request, body: sent, signal };
      if (url.origin === appView) {
        publicCalls.push(call);
        strictEqual(request.headers["authorization"], undefined);
        strictEqual(request.headers["atproto-proxy"], undefined);
        strictEqual(request.headers[proofHeader], undefined);
        return HttpClientResponse.fromWeb(request, Response.json(labelPage));
      }

      const proof = checkedProof(call);
      ok(!seenProofs.has(proof));
      seenProofs.add(proof);
      if (url.href === tokenEndpoint) {
        strictEqual(request.method, "POST");
        strictEqual(request.headers["authorization"], undefined);
        strictEqual(request.headers["atproto-proxy"], undefined);
        const form = new URLSearchParams(new TextDecoder().decode(sent));
        strictEqual(form.get("grant_type"), "refresh_token");
        const refreshToken = form.get("refresh_token");
        tokenCalls.push(call);
        const rotate = Effect.sync(() => {
          strictEqual(refreshToken, `fake-refresh-${grants.length}`);
          grants.push(refreshToken);
          return options.rejectRefresh
            ? Response.json({ error: "invalid_grant" }, { status: 400 })
            : Response.json({
                access_token: `fake-access-${grants.length}`,
                refresh_token: `fake-refresh-${grants.length}`,
              });
        });
        const reply = yield* options.issuer?.(call, rotate) ?? rotate;
        return HttpClientResponse.fromWeb(
          request,
          withDefaultNonce(reply, "issuer-default", options.omitIssuerNonce),
        );
      }
      strictEqual(url.origin, pds);
      const authorization = request.headers["authorization"];
      ok(
        authorization !== undefined &&
          Text.startsWith(authorization, "DPoP fake-access-"),
      );
      pdsCalls.push(call);
      const response = yield* resource(call);
      return HttpClientResponse.fromWeb(
        request,
        withDefaultNonce(response, "pds-default", options.omitResourceNonce),
      );
    }),
  );
  const session = yield* fakeOAuth(http, {
    pds,
    tokenEndpoint,
    initial,
    saveRotated: options.saveRotated,
  });
  return { session, pdsCalls, publicCalls, grants, tokenCalls };
});

export function requireNonce(server: "pds" | "issuer", nonce: string) {
  const headers = new Headers({ "dpop-nonce": nonce });
  if (server === "pds") {
    headers.set("www-authenticate", nonceChallenge);
    headers.set(rejectedBeforeHandler, "1");
  }
  return Response.json(
    { error: "use_dpop_nonce" },
    {
      status: server === "pds" ? 401 : 400,
      headers,
    },
  );
}

export function rejectToken(beforeHandler: boolean) {
  const headers = new Headers({ "www-authenticate": expiredChallenge });
  if (beforeHandler) headers.set(rejectedBeforeHandler, "1");
  return Response.json({ error: "FixtureExpired" }, { status: 401, headers });
}

export function lostResponse(call: Call) {
  return Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({
        request: call.request,
        description: "The fixture dropped the response",
      }),
    }),
  );
}

export function failure<A, E>(exit: Exit.Exit<A, E>) {
  ok(Exit.isFailure(exit));
  return Option.getOrThrow(Cause.findErrorOption(exit.cause));
}
