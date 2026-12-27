import {
  Array as Arr,
  ByteSize,
  Cause,
  Result,
  Data,
  Effect,
  pipe,
  Predicate,
  Option,
  Record as Rec,
  Schema,
  Stream,
  String as Text,
} from "effect";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { buffer } from "node:stream/consumers";
import type { Plugin } from "vite";

const assetsPrefix = "/@atproto/oauth-provider/~assets/";
const apiPrefix = "/@atproto/oauth-provider/~api";
const authorizePath = "/oauth/authorize";
const redirectPath = authorizePath + "/redirect";
const site = "http://localhost";
const maxBodyBytes = ByteSize.toNumberUnsafe(ByteSize.kibibytes(64));

const pdsRoutes = new Map([
  ["/xrpc/com.atproto.identity.resolveHandle", "GET"],
  ["/.well-known/did.json", "GET"],
  ["/.well-known/oauth-protected-resource", "GET"],
  ["/xrpc/com.atproto.repo.createRecord", "POST"],
  ["/xrpc/com.atproto.repo.putRecord", "POST"],
  ["/xrpc/com.atproto.repo.deleteRecord", "POST"],
]);

const issuerRoutes = new Map([
  ["/.well-known/oauth-authorization-server", "GET"],
  ["/oauth/par", "POST"],
  ["/oauth/token", "POST"],
  ["/oauth/revoke", "POST"],
]);

const wireRoutes = new Map([
  ["appview", new Map([["/xrpc/com.example.appview.getTimeline", "GET"]])],
  ["pds-a", pdsRoutes],
  ["pds-b", pdsRoutes],
  ["issuer-a", issuerRoutes],
  ["issuer-b", issuerRoutes],
]);

const issuerApi = new Map([
  ["/sign-in", "POST"],
  ["/consent", "POST"],
  ["/reject", "POST"],
  ["/device-sessions", "GET"],
  ["/consent-terms", "POST"],
]);

const ConsentRedirect = Schema.fromJsonString(
  Schema.Struct({ url: Schema.String }),
);

const requestHeaders = [
  "accept",
  "authorization",
  "content-type",
  "dpop",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "user-agent",
  "x-csrf-token",
];

const excludedHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "location",
  "set-cookie",
  "transfer-encoding",
]);

type Issuer = "issuer-a" | "issuer-b";

interface Route {
  readonly origin: string;
  readonly path: string;
  readonly issuer?: Issuer;
  readonly referrer?: URL;
}

const issuerFrom = (url: URL) => {
  const issuer = url.searchParams.get("preview_issuer");

  return issuer === "issuer-a" || issuer === "issuer-b" ? issuer : undefined;
};

function loopbackOrigin(value?: string) {
  if (!value || !URL.canParse(value)) return undefined;

  const url = new URL(value);

  return (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
    url.protocol === "http:" &&
    url.href === url.origin + "/"
    ? url.origin
    : undefined;
}

function selectUiRoute(
  req: IncomingMessage,
  url: URL,
  origins: Readonly<Record<Issuer, string>>,
  callback: string,
): Option.Option<Route> {
  const pathname = url.pathname;

  const referrer =
    req.headers.referer && URL.canParse(req.headers.referer)
      ? new URL(req.headers.referer)
      : undefined;

  const trustedReferrer =
    req.headers["sec-fetch-site"] === "same-origin" &&
    referrer?.pathname === authorizePath &&
    (referrer.protocol === "https:" ||
      loopbackOrigin(referrer.origin) !== undefined) &&
    (req.headers.origin === undefined || req.headers.origin === referrer.origin)
      ? referrer
      : undefined;

  if (Text.startsWith(pathname, assetsPrefix) && req.method === "GET")
    return Option.some({ origin: origins["issuer-a"], path: pathname });

  const isApi = Text.startsWith(pathname, apiPrefix);

  if (isApi && !trustedReferrer) return Option.none();

  const issuer = issuerFrom(isApi ? (trustedReferrer ?? url) : url);

  if (!issuer) return Option.none();

  if (pathname === redirectPath) {
    if (
      !trustedReferrer ||
      issuerFrom(trustedReferrer) !== issuer ||
      url.searchParams.get("redirect_uri") !== callback
    )
      return Option.none();
  }

  const method = isApi
    ? issuerApi.get(Text.slice(pathname, apiPrefix.length))
    : "GET";

  if (!method || req.method !== method) return Option.none();

  url.searchParams.delete("preview_issuer");

  trustedReferrer?.searchParams.delete("preview_issuer");

  const route: Route = {
    origin: origins[issuer],
    path: url.pathname + url.search,
    issuer,
  };

  return Option.some(
    trustedReferrer ? { ...route, referrer: trustedReferrer } : route,
  );
}

function selectWireRoute(
  url: URL,
  method: IncomingMessage["method"],
  origins: Readonly<Record<string, string>>,
): Option.Option<Route> {
  const [, , target = "", ...path] = Text.split(url.pathname, "/");
  const pathname = "/" + Arr.join(path, "/");
  const allowed = wireRoutes.get(target)?.get(pathname);

  if (!allowed || allowed !== method) return Option.none();

  const origin = origins[target];

  return origin
    ? Option.some({ origin, path: pathname + url.search })
    : Option.none();
}

class GatewayFailure extends Data.TaggedError("PreviewGatewayFailure")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const upstreamFailure = (cause: unknown) =>
  new GatewayFailure({ message: "The preview request failed.", cause });

const authorizationLocation = Effect.fnUntraced(function* (
  value: string,
  route: Route,
  callback: string,
) {
  const target = URL.parse(value, route.origin);

  if (!target)
    return yield* new GatewayFailure({ message: "Invalid issuer redirect." });

  if (target.origin + target.pathname === callback)
    return target.pathname + target.hash;

  if (
    target.origin !== route.origin ||
    !route.issuer ||
    (target.pathname !== authorizePath && target.pathname !== redirectPath)
  )
    return yield* new GatewayFailure({
      message: "The issuer returned a redirect outside the preview.",
    });

  target.searchParams.set("preview_issuer", route.issuer);

  return target.pathname + target.search + target.hash;
});

class RequestBodyTooLarge extends Data.TaggedError(
  "PreviewRequestBodyTooLarge",
) {}

function issuerCookies(value: string, issuer: Issuer) {
  const prefix = issuer + "-";

  return pipe(
    Text.split(value, ";"),
    Arr.map(Text.trim),
    Arr.flatMap((part) => {
      if (Text.startsWith(part, prefix))
        return [Text.slice(part, prefix.length)];

      return Text.startsWith(part, "csrf-token=") ? [part] : [];
    }),
    Arr.join("; "),
  );
}

const readBody = Effect.fnUntraced(function* (req: IncomingMessage) {
  if (req.method !== "POST") return undefined;

  const bytes = new Uint8Array(maxBodyBytes);
  let size = 0;

  yield* Stream.fromAsyncIterable(
    req.iterator({ destroyOnReturn: false }),
    upstreamFailure,
  ).pipe(
    Stream.runForEach(
      (chunk): Effect.Effect<void, GatewayFailure | RequestBodyTooLarge> => {
        if (!Predicate.isUint8Array(chunk))
          return Effect.fail(
            new GatewayFailure({ message: "Expected a raw request body." }),
          );

        if (size + chunk.length > maxBodyBytes)
          return Effect.fail(new RequestBodyTooLarge());

        bytes.set(chunk, size);
        size += chunk.length;

        return Effect.void;
      },
    ),
  );

  return bytes.subarray(0, size);
});

function forwardedHeaders(req: IncomingMessage, route: Route) {
  const headers = new Headers();

  const copyHeader = (name: string) => {
    const value = req.headers[name];

    if (Predicate.isString(value)) headers.set(name, value);
  };

  Arr.forEach(requestHeaders, copyHeader);

  const [path] = Text.split(route.path, "?");

  if (
    path === "/xrpc/com.atproto.repo.createRecord" ||
    path === "/xrpc/com.example.appview.getTimeline"
  ) {
    Arr.forEach(["traceparent", "b3"], copyHeader);
  }

  if (route.issuer) {
    const cookie = req.headers.cookie;

    if (cookie) headers.set("cookie", issuerCookies(cookie, route.issuer));
  }

  if (route.referrer) {
    const referrer = new URL(
      route.referrer.pathname + route.referrer.search,
      route.origin,
    );

    headers.set("referer", referrer.href);

    if (req.headers.origin) headers.set("origin", route.origin);
  }

  return headers;
}

const forward = Effect.fnUntraced(function* (
  req: IncomingMessage,
  res: ServerResponse,
  route: Route,
  callback: string,
) {
  const headers = forwardedHeaders(req, route);
  const body = yield* readBody(req);

  const response = yield* Effect.callback<IncomingMessage, GatewayFailure>(
    (resume, signal) => {
      // The provider validates the browser's navigation mode. Node fetch replaces
      // Sec-Fetch-Mode with its own mode, so preserve it at the HTTP boundary.
      const upstream = request(
        route.origin + route.path,
        {
          method: req.method ?? "GET",
          headers: Rec.fromEntries(headers),
          signal,
        },
        (incoming) => resume(Effect.succeed(incoming)),
      );

      upstream.once("error", (cause) =>
        resume(Effect.fail(upstreamFailure(cause))),
      );
      upstream.end(body);
    },
  );

  const payload = yield* Effect.tryPromise({
    try: () => buffer(response),
    catch: upstreamFailure,
  }).pipe(Effect.onInterrupt(() => Effect.sync(() => response.destroy())));

  const status = response.statusCode ?? 502;
  const location = response.headers.location;
  const output = new Map<string, string | Array<string>>();

  if (location)
    output.set(
      "location",
      yield* authorizationLocation(location, route, callback),
    );

  Arr.forEach(Rec.toEntries(response.headers), ([name, value]) => {
    if (!excludedHeaders.has(name) && value !== undefined)
      output.set(name, value);
  });

  const cookies = response.headers["set-cookie"];

  if (route.issuer && cookies)
    output.set(
      "set-cookie",
      Arr.map(cookies, (cookie) =>
        Text.startsWith(cookie, "csrf-token=")
          ? cookie
          : route.issuer + "-" + cookie,
      ),
    );

  if (
    route.referrer &&
    status === 200 &&
    (route.path === apiPrefix + "/consent" ||
      route.path === apiPrefix + "/reject")
  ) {
    const result = yield* Schema.decodeEffect(ConsentRedirect)(
      payload.toString(),
    );

    const redirect = yield* authorizationLocation(result.url, route, callback);
    const url = new URL(redirect, route.referrer.origin);

    const encoded = yield* Schema.encodeEffect(ConsentRedirect)({
      url: url.href,
    });

    res.writeHead(status, Rec.fromEntries(output)).end(encoded);

    return;
  }

  res.writeHead(status, Rec.fromEntries(output)).end(payload);
});

/**
 * Proxy only the two demo issuers, two PDSes and AppView through Vite dev.
 */
export const previewGateway = Effect.fnUntraced(function* (
  env: Readonly<Record<string, string>>,
) {
  const origin = (name: string) => {
    const schema = Schema.String.check(
      Schema.makeFilter((value) => loopbackOrigin(value) !== undefined, {
        message: "Expected a loopback origin in " + name,
      }),
    );

    return Schema.decodeEffect(schema)(env[name] ?? "").pipe(
      Effect.map((value) => new URL(value).origin),
    );
  };

  const callback = (yield* origin("VITE_PREVIEW_CALLBACK")) + "/";

  const issuers = {
    "issuer-a": yield* origin("VITE_PREVIEW_ISSUER_A"),
    "issuer-b": yield* origin("VITE_PREVIEW_ISSUER_B"),
  };

  const origins = {
    ...issuers,
    "pds-a": yield* origin("VITE_PDS_A_ORIGIN"),
    "pds-b": yield* origin("VITE_PDS_B_ORIGIN"),
    appview: yield* origin("VITE_APPVIEW_ORIGIN"),
  };

  return plugin(origins, callback);
});

function plugin(
  origins: Readonly<Record<string, string>> & Record<Issuer, string>,
  callback: string,
): Plugin {
  return {
    name: "atproto-local-preview",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", site);
        const pathname = url.pathname;
        const isWire = Text.startsWith(pathname, "/__preview/");

        const isIssuer =
          pathname === authorizePath ||
          pathname === redirectPath ||
          Text.startsWith(pathname, apiPrefix) ||
          Text.startsWith(pathname, assetsPrefix);

        if (!isWire && !isIssuer) {
          next();

          return;
        }

        const route = isWire
          ? selectWireRoute(url, req.method, origins)
          : selectUiRoute(req, url, origins, callback);

        if (Option.isNone(route)) {
          res.writeHead(404).end();

          return;
        }

        const forwardRequest = forward(req, res, route.value, callback).pipe(
          Effect.timeout("10 seconds"),
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              const failure = Result.getOrUndefined(Cause.findError(cause));

              const tooLarge = Predicate.isTagged(
                failure,
                "PreviewRequestBodyTooLarge",
              );

              if (!tooLarge && !Cause.hasInterruptsOnly(cause)) {
                yield* Effect.logWarning("Preview gateway request failed", {
                  upstream: route.value.origin,
                  failure: failure?._tag ?? "Defect",
                });
              }

              if (res.headersSent) {
                res.destroy();

                return;
              }

              res
                .writeHead(tooLarge ? 413 : 502, {
                  "content-type": "text/plain",
                  "cache-control": "no-store",
                })
                .end("The demo service could not complete the request.");
            }),
          ),
        );

        Effect.runFork(forwardRequest);
      });
    },
  };
}
