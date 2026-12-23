/**
 * Serve XRPC queries, procedures and subscriptions with an Effect HTTP
 * router. Assemble the endpoints with {@link group}, register each one
 * with {@link handlers} and supply the resulting Layer to {@link layer}.
 *
 * Use the same descriptors for the client and server. The server decodes
 * incoming fields, runs your handler and encodes the declared response.
 * Protect individual queries and procedures with `.requireAccount`. The
 * server calls your {@link AccountVerifier} before decoding each protected
 * request and supplies {@link CurrentAccount} to the handler.
 *
 * ## Quickstart
 *
 * **Example** (Send a request to an in-process XRPC router)
 *
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import { HttpRouter, HttpServer } from "effect/http";
 * import { Xrpc, XrpcServer } from "effect-atproto";
 *
 * const greet = Xrpc.query("com.example.demo.greet", {
 *   params: Schema.Struct({ name: Schema.String }),
 *   output: Xrpc.json(Schema.Struct({ message: Schema.String })),
 * });
 * const demo = XrpcServer.group("demo", greet);
 * const handlers = XrpcServer.handlers(demo, (builder) =>
 *   builder.handle(greet, ({ params }) =>
 *     Effect.succeed({ message: `Hello, ${params.name}!` }),
 *   ),
 * );
 *
 * const app = HttpRouter.toWebHandler(
 *   XrpcServer.layer(demo).pipe(Layer.provide([handlers, HttpServer.layerServices])),
 * );
 *
 * try {
 *   const url = `https://demo.test/xrpc/${greet.nsid}?name=Ada`;
 *   const response = await app.handler(new Request(url));
 *   console.log(await response.json());
 * } finally {
 *   await app.dispose();
 * }
 * ```
 */

import {
  Array as Arr,
  Cause,
  Context,
  Data,
  Effect,
  Layer,
  Option,
  Predicate,
  Record as Rec,
  Result,
  Schema,
  Scope,
  Stream,
  String as Text,
  type Types,
} from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import type * as Xrpc from "./Xrpc.js";
import type {
  Endpoint,
  ErrorCode,
  HandlerOutput,
  HandlerRequest,
  Operation,
  OutgoingBytes,
  ServerServices,
  SingleOperation,
  SubscriptionFrameTrace,
  SubscriptionServerServices,
  UploadReadError,
} from "./XrpcTypes.js";
import {
  matchContentType,
  outgoingBytes,
  reportedContentLength,
} from "./internal/bytes.js";
import { invalidDefinition } from "./internal/definition.js";
import { writeError, writeMessage } from "./internal/eventStream.js";
import { decodeParams } from "./internal/queryParams.js";
import {
  type UnaryEndpoint,
  type SubscriptionEndpoint,
  isNsid,
  jsonMediaType,
  path,
  responseMediaType,
} from "./internal/xrpc.js";

/**
 * A named set of endpoints and their account requirements. Calling
 * `.requireAccount(endpoint)` returns a new group and leaves the original
 * policy unchanged.
 *
 * **Details**
 *
 * Protected handlers can read {@link CurrentAccount} after authentication.
 * The application still decides which operations that account may perform.
 *
 * **Gotchas**
 *
 * Pass the same descriptor object you gave {@link group}. A copy with the
 * same NSID fails the identity check. Only queries and procedures can
 * require an account.
 */
export interface Group<
  Name extends string = string,
  Endpoints extends ReadonlyArray<Operation> = ReadonlyArray<Operation>,
  in out Protected extends Endpoint = never,
> {
  readonly name: Name;
  readonly endpoints: Endpoints;
  readonly protectedEndpoints: ReadonlyArray<Protected>;

  /**
   * Require authentication for this query or procedure. Repeating the
   * call for the same descriptor keeps one entry.
   */
  readonly requireAccount: <D extends Extract<Endpoints[number], Endpoint>>(
    endpoint: SingleOperation<D>,
  ) => Group<Name, Endpoints, Protected | D>;
}

function makeGroup<
  Name extends string,
  Endpoints extends ReadonlyArray<Operation>,
  Protected extends Endpoint,
>(
  name: Name,
  endpoints: Endpoints,
  protectedEndpoints: ReadonlyArray<Protected>,
): Group<Name, Endpoints, Protected> {
  return {
    name,
    endpoints,
    protectedEndpoints,
    requireAccount: <D extends Extract<Endpoints[number], Endpoint>>(
      endpoint: SingleOperation<D>,
    ) => {
      const registered = Arr.findFirst(
        endpoints,
        (candidate) => candidate === endpoint,
      );

      if (
        Option.isNone(registered) ||
        Predicate.isTagged(registered.value, "Subscription")
      ) {
        return invalidDefinition(
          `Invalid XRPC account protection: ${endpoint.nsid}`,
        );
      }

      return makeGroup<Name, Endpoints, Protected | D>(
        name,
        endpoints,
        Arr.dedupe([...protectedEndpoints, endpoint]),
      );
    },
  };
}

/**
 * Assemble a group from the supplied endpoint descriptors. All endpoints
 * start public. Call `.requireAccount(endpoint)` on the returned {@link Group}
 * to protect a query or procedure.
 *
 * **Details**
 *
 * Choose a distinct group name for each set of handlers in the same
 * Effect context. The name identifies the handler service. Each route
 * uses the endpoint's NSID under `/xrpc/`.
 *
 * **Example** (Group repository queries with a subscription)
 *
 * ```ts
 * import { Sync, XrpcServer } from "effect-atproto";
 *
 * const sync = XrpcServer.group(
 *   "sync",
 *   Sync.getLatestCommit,
 *   Sync.getRepo,
 *   Sync.subscribeRepos,
 * );
 * ```
 */
export const group = <
  const Name extends string,
  const Endpoints extends ReadonlyArray<Operation>,
>(
  name: Name,
  ...endpoints: Endpoints
): Group<Name, Endpoints> => makeGroup(name, endpoints, []);

/**
 * The account identity and OAuth scopes returned by {@link AccountVerifier}.
 * A protected handler reads these values through {@link CurrentAccount}.
 */
export interface VerifiedAccount {
  /**
   * The verified account DID for this request.
   */
  readonly did: string;

  /**
   * The OAuth scopes granted to the caller. The handler checks the grants
   * required for the requested operation.
   */
  readonly scopes: ReadonlyArray<string>;
}

/**
 * The authenticated account for one request. The server supplies
 * this service during request decoding, handler execution and
 * response encoding.
 *
 * **Example** (Read the account inside a protected handler)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { XrpcServer } from "effect-atproto";
 *
 * const caller = Effect.gen(function* () {
 *   const { did, scopes } = yield* XrpcServer.CurrentAccount;
 *   return { did, grantCount: scopes.length };
 * });
 * ```
 */
export class CurrentAccount extends Context.Service<
  CurrentAccount,
  VerifiedAccount
>()("effect-atproto/CurrentAccount") {}

/**
 * Request metadata passed to {@link AccountVerifier.verify} before XRPC
 * reads the body. The verifier resolves `target` against the deployment's
 * trusted public origin when checking the DPoP proof.
 */
export interface AccountRequest {
  readonly method: string;
  readonly target: string;
  readonly headers: Readonly<Partial<Record<string, string>>>;
}

/**
 * A successful verification result. The server provides `account` as
 * {@link CurrentAccount} and sends `nonce` in the response's `DPoP-Nonce`
 * header.
 */
export interface VerifiedAccountRequest {
  readonly account: VerifiedAccount;
  readonly nonce: string;
}

/**
 * A credential challenge that ends the request with HTTP 401.
 * The server sends the verifier's nonce and a `WWW-Authenticate`
 * challenge. The handler does not run.
 *
 * **Details**
 *
 * `MissingCredentials` produces `AuthenticationRequired`, `InvalidToken`
 * produces `invalid_token` and `NonceRequired` produces `use_dpop_nonce`.
 *
 * **Example** (Request a new proof with a server-issued nonce)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { XrpcServer } from "effect-atproto";
 *
 * const requireNonce = (nonce: string) =>
 *   Effect.fail(new XrpcServer.AccountChallenge({ reason: "NonceRequired", nonce }));
 * ```
 */
export class AccountChallenge extends Data.TaggedError("XrpcAccountChallenge")<{
  readonly reason: "MissingCredentials" | "InvalidToken" | "NonceRequired";
  readonly nonce: string;
}> {}

/**
 * The verifier could not establish an authentication result. The server
 * returns HTTP 500 with `InternalServerError` and includes the nonce if
 * available. The optional `cause` stays on the server.
 */
export class AccountVerifierUnavailable extends Data.TaggedError(
  "XrpcAccountVerifierUnavailable",
)<{
  readonly nonce?: string;
  readonly cause?: unknown;
}> {}

/**
 * The application's service for verifying DPoP credentials against the
 * configured server audience and origin. Supply this service to {@link layer}
 * when the group requires an account on any endpoint.
 */
export class AccountVerifier extends Context.Service<
  AccountVerifier,
  {
    /**
     * Check the request metadata and return the verified account and a
     * resource-server nonce. Fail with {@link AccountChallenge} for a
     * credential rejection or {@link AccountVerifierUnavailable} when
     * verification cannot complete.
     */
    readonly verify: (
      request: AccountRequest,
    ) => Effect.Effect<
      VerifiedAccountRequest,
      AccountChallenge | AccountVerifierUnavailable
    >;
  }
>()("effect-atproto/AccountVerifier") {}

const authHeaders = (nonce?: string) =>
  nonce === undefined
    ? { "cache-control": "no-store" }
    : { "cache-control": "no-store", "dpop-nonce": nonce };

const unavailable = (nonce?: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: "InternalServerError" },
    { status: 500, headers: authHeaders(nonce) },
  );

const challengeCodes = {
  NonceRequired: "use_dpop_nonce",
  InvalidToken: "invalid_token",
  MissingCredentials: "AuthenticationRequired",
} as const;

function renderChallenge(challenge: AccountChallenge) {
  const code = challengeCodes[challenge.reason];

  const authenticate =
    code === "AuthenticationRequired" ? "DPoP" : `DPoP error="${code}"`;

  return HttpServerResponse.jsonUnsafe(
    { error: code },
    {
      status: 401,
      headers: {
        ...authHeaders(challenge.nonce),
        "www-authenticate": authenticate,
      },
    },
  );
}

const makeProtection = (verifier: AccountVerifier["Service"]) =>
  Effect.fn("RequireAccount.protect")(
    (request: Request, serve: Serve<CurrentAccount>) =>
      Effect.suspend(() =>
        verifier.verify({
          method: request.method,
          target: request.url,
          headers: request.headers,
        }),
      ).pipe(
        Effect.matchEffect({
          onFailure: (failure) =>
            Effect.succeed(
              Predicate.isTagged(failure, "XrpcAccountChallenge")
                ? renderChallenge(failure)
                : unavailable(failure.nonce),
            ),
          onSuccess: ({ account, nonce }) =>
            Effect.suspend(() => serve(request)).pipe(
              Effect.provideService(CurrentAccount, account),
              Effect.map(HttpServerResponse.setHeaders(authHeaders(nonce))),
              Effect.catchDefect(() => Effect.succeed(unavailable(nonce))),
            ),
        }),
        Effect.catchDefect(() => Effect.succeed(unavailable())),
      ),
  );

/**
 * A handler failure created by {@link error}. The `code` identifies an
 * error declared by the endpoint. The optional `message` is visible to
 * the remote caller.
 */
export interface DeclaredError<Code extends string> extends Data.TaggedEnum<{
  XrpcDeclaredError: object;
}> {
  readonly code: Code;
  readonly message?: string;
}

interface DeclaredErrorConstructor extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: DeclaredError<this["A"] & string>;
}

const { XrpcDeclaredError } = Data.taggedEnum<DeclaredErrorConstructor>();

/**
 * Create a declared XRPC failure. Pass it to `Effect.fail` in a query
 * or procedure, or to `Stream.fail` to end a subscription with an error
 * frame.
 *
 * **Details**
 *
 * Declare the code in the descriptor's `errors` array. For a query or
 * procedure, supply an integer HTTP status from 400 to 599 for every
 * declared code when registering the handler.
 *
 * **Example** (Return HTTP 404 for a missing note)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Xrpc, XrpcServer } from "effect-atproto";
 *
 * const read = Xrpc.query("com.example.notes.read", {
 *   params: Schema.Struct({ id: Schema.String }),
 *   output: Xrpc.json(Schema.Struct({ text: Schema.String })),
 *   errors: ["NoteNotFound"],
 * });
 * const notes = XrpcServer.group("notes", read);
 *
 * const handlers = XrpcServer.handlers(notes, (builder) =>
 *   builder.handle(read, ({ params }) =>
 *     params.id === "welcome"
 *       ? Effect.succeed({ text: "Welcome!" })
 *       : Effect.fail(XrpcServer.error("NoteNotFound")),
 *     { errorStatus: { NoteNotFound: 404 } },
 *   ),
 * );
 * ```
 */
export const error = <const Code extends string>(
  code: Code,
  options?: { readonly message?: string },
): DeclaredError<Code> => XrpcDeclaredError<Code>({ ...options, code });

type Request = HttpServerRequest.HttpServerRequest;

type SearchParams = HttpServerRequest.ParsedSearchParams;

type Response = HttpServerResponse.HttpServerResponse;

type UnaryHandler<D extends Endpoint, R, BodyR> = (
  request: HandlerRequest<D>,
) => Effect.Effect<
  HandlerOutput<D, BodyR>,
  DeclaredError<ErrorCode<D>> | UploadReadError<D>,
  R
>;

type SubscriptionHandler<D extends Xrpc.Subscription, R> = (
  request: HandlerRequest<D>,
) => Stream.Stream<Xrpc.SubscriptionMessage<D>, DeclaredError<ErrorCode<D>>, R>;

type Handler<D extends Operation, R, BodyR> = D extends Xrpc.Subscription
  ? SubscriptionHandler<D, R>
  : D extends Endpoint
    ? UnaryHandler<D, R, BodyR>
    : never;

type Statuses<D> = D extends Xrpc.Subscription
  ? readonly [
      options?: {
        /** Correlate frame encoding and sending with the message's causal parent. */
        readonly traceFrame?: SubscriptionFrameTrace<D>;
      },
    ]
  : [ErrorCode<D>] extends [never]
    ? readonly []
    : readonly [
        { readonly errorStatus: Readonly<Record<ErrorCode<D>, number>> },
      ];

type RouteServices<D, R> =
  | ServerServices<D>
  | SubscriptionServerServices<D>
  | R;

type UnprotectedAccount<D extends Operation, Guarded, R> = [D] extends [Guarded]
  ? never
  : CurrentAccount extends RouteServices<D, R>
    ? D["nsid"]
    : never;

type Serve<R> = (
  request: Request,
) => Effect.Effect<Response, never, R | SearchParams | Scope.Scope>;

type Route<R> = {
  readonly endpoint: Operation;
} & (
  | { readonly authenticated: Serve<R | CurrentAccount> }
  | { readonly serve: Serve<R> }
);

type PendingRoute<R> = Route<R> & {
  readonly issue: Option.Option<BindingError>;
};

const remaining = Symbol("remaining");
const routes = Symbol("routes");
const missingAccountMiddleware = Symbol("missingAccountMiddleware");

class HandlerBuilder<
  Remaining extends Operation,
  Guarded extends Endpoint,
  R,
  MissingAccountMiddleware extends string = never,
> {
  declare readonly [remaining]: Remaining;
  declare readonly [missingAccountMiddleware]: MissingAccountMiddleware;
  readonly [routes]: ReadonlyArray<PendingRoute<R>>;

  constructor(
    private readonly protectedEndpoints: ReadonlySet<Operation>,
    registered: ReadonlyArray<PendingRoute<R>>,
  ) {
    this[routes] = registered;
  }

  /**
   * Implement one concrete endpoint in the group. Unary handlers return an `Effect` and
   * bind declared errors to HTTP statuses. Subscription handlers return a
   * `Stream` and send declared errors as terminal WebSocket messages.
   * Use `.requireAccount(endpoint)` before registering a handler that reads `CurrentAccount`.
   */
  handle<D extends Remaining, HR, BodyR = never>(
    endpoint: SingleOperation<D>,
    fn: Handler<NoInfer<D>, HR, BodyR>,
    ...options: Statuses<NoInfer<D>>
  ): HandlerBuilder<
    Exclude<Remaining, D>,
    Guarded,
    R | Exclude<RouteServices<D, HR | BodyR>, Scope.Scope | CurrentAccount>,
    MissingAccountMiddleware | UnprotectedAccount<D, Guarded, HR | BodyR>
  >;
  // The overload tracks the remaining endpoints and services across the full chain.
  handle<
    P extends Schema.Top,
    I extends Schema.Top,
    O extends Schema.Top,
    M extends Schema.Top,
    HR,
    Args extends Registration<P, I, O, M, HR>,
  >(...registration: Args) {
    const binding = isSubscription(registration)
      ? bindSubscription(registration)
      : bind(registration);

    const route = this.protectedEndpoints.has(binding.endpoint)
      ? {
          endpoint: binding.endpoint,
          issue: binding.issue,
          authenticated: binding.serve,
        }
      : binding;

    return new HandlerBuilder<
      Remaining,
      Guarded,
      R | Effect.Services<ReturnType<typeof binding.serve>>,
      string
    >(this.protectedEndpoints, [...this[routes], route]);
  }
}

type GroupPolicy = Pick<
  Group<string, ReadonlyArray<Operation>, Endpoint>,
  "name" | "endpoints" | "protectedEndpoints"
>;

type ProtectedEndpoint<G extends GroupPolicy> = G["protectedEndpoints"][number];

type RequiredVerifier<G extends GroupPolicy> = [ProtectedEndpoint<G>] extends [
  never,
]
  ? never
  : AccountVerifier;

interface GroupHandlers<G extends GroupPolicy> {
  readonly "effect-atproto/XrpcServer/Handlers": G;
}

interface RegisteredGroup {
  readonly group: GroupPolicy;
  readonly routes: ReadonlyArray<Route<never>>;
}

const groupHandlers = <G extends GroupPolicy>(api: G) =>
  Context.Service<GroupHandlers<G>, RegisteredGroup>(
    `effect-atproto/XrpcServer/${api.name}`,
  );

class BindingError extends Data.TaggedError("XrpcBindingError")<{
  readonly message: string;
}> {}

function validateStatuses(
  endpoint: Endpoint,
  statuses: ReadonlyMap<string, number>,
) {
  const codes = new Set(endpoint.errors);

  for (const code of codes) {
    if (!statuses.has(code))
      return Option.some(
        new BindingError({
          message: `Missing HTTP status for ${endpoint.nsid}: ${code}`,
        }),
      );
  }

  for (const [code, status] of statuses) {
    if (
      !codes.has(code) ||
      !Number.isInteger(status) ||
      status < 400 ||
      status > 599
    ) {
      return Option.some(
        new BindingError({
          message: `Invalid HTTP error binding for ${endpoint.nsid}: ${code}`,
        }),
      );
    }
  }

  return Option.none<BindingError>();
}

function validateGroup(
  api: GroupPolicy,
  registered: ReadonlyArray<PendingRoute<unknown>>,
  protectedEndpoints: ReadonlySet<Operation>,
) {
  const names = new Set<string>();
  const descriptors = new Set(api.endpoints);

  for (const route of registered) {
    if (Option.isSome(route.issue)) return route.issue.value;
    const { endpoint } = route;
    const authenticated = "authenticated" in route;

    // A cached builder can share descriptors with a group that has a different policy.
    if (authenticated !== protectedEndpoints.has(endpoint))
      return new BindingError({
        message: `Invalid account protection for ${endpoint.nsid}`,
      });

    if (
      !descriptors.delete(endpoint) ||
      !isNsid(endpoint.nsid) ||
      names.has(endpoint.nsid)
    ) {
      return new BindingError({
        message: `Invalid or duplicate XRPC binding: ${endpoint.nsid}`,
      });
    }

    names.add(endpoint.nsid);
  }

  if (descriptors.size > 0)
    return new BindingError({
      message: `Missing XRPC handlers for ${api.name}`,
    });

  return undefined;
}

/**
 * Build a Layer of typed handlers for a group. Chain `.handle` once per
 * endpoint, passing the original descriptor and a function that receives
 * the decoded `params` and `input` fields the endpoint declares.
 *
 * **Details**
 *
 * Return an `Effect` from a query or procedure and a `Stream` of
 * {@link Xrpc.SubscriptionMessage} values from a subscription. Use
 * {@link error} for declared failures. A subscription can also take a
 * `traceFrame` callback to select tracing metadata for each event.
 *
 * Supply handler and schema dependencies to this Layer. Each request
 * gets its own scope. A handler or codec that uses {@link CurrentAccount}
 * requires `.requireAccount(endpoint)` on the group.
 *
 * **Gotchas**
 *
 * Choose a concrete group and its protection policy before registration.
 * Missing handlers, duplicate NSIDs and invalid status mappings cause
 * defects when the Layer builds.
 *
 * **Example** (Send a ready event when a subscriber connects)
 *
 * ```ts
 * import { Schema, Stream } from "effect";
 * import { Xrpc, XrpcServer } from "effect-atproto";
 *
 * const events = Xrpc.subscription("com.example.demo.events", {
 *   message: { "#ready": Schema.Struct({ version: Schema.Int }) },
 * });
 * const demo = XrpcServer.group("demo", events);
 * const ready: Xrpc.SubscriptionMessage<typeof events> = {
 *   _tag: "#ready",
 *   payload: { version: 1 },
 * };
 *
 * const handlers = XrpcServer.handlers(demo, (builder) =>
 *   builder.handle(events, () => Stream.make(ready)),
 * );
 * ```
 */
export const handlers = <G extends GroupPolicy, R>(
  api: G & (Types.IsUnion<G> extends true ? never : G),
  build: (
    builder: HandlerBuilder<
      G["endpoints"][number],
      ProtectedEndpoint<G>,
      never
    >,
  ) => HandlerBuilder<
    never,
    ProtectedEndpoint<G>,
    Exclude<R, Scope.Scope | CurrentAccount>
  >,
) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const dependencies = yield* Effect.context<R>();

      // Keep the request scope and account local to each invocation.
      const context = Context.omit(CurrentAccount, Scope.Scope)(dependencies);

      const protectedEndpoints = new Set<Operation>(api.protectedEndpoints);

      const registered = build(
        new HandlerBuilder<G["endpoints"][number], ProtectedEndpoint<G>, never>(
          protectedEndpoints,
          [],
        ),
      )[routes];

      const issue = validateGroup(api, registered, protectedEndpoints);

      if (issue) return yield* Effect.die(issue);

      const provide =
        <S>(serve: Serve<S>) =>
        (request: Request) =>
          Effect.provideContext(serve(request), context);

      return Context.make(groupHandlers<G>(api), {
        group: api,
        routes: Arr.map(registered, (route): Route<never> =>
          "authenticated" in route
            ? {
                endpoint: route.endpoint,
                authenticated: provide(route.authenticated),
              }
            : { endpoint: route.endpoint, serve: provide(route.serve) },
        ),
      });
    }),
  );

const protectionFor = Effect.fnUntraced(function* (api: GroupPolicy) {
  if (api.protectedEndpoints.length === 0) return undefined;

  const verifier = yield* Effect.serviceOption(AccountVerifier);

  if (Option.isNone(verifier))
    return yield* Effect.die(
      new BindingError({
        message: `Provide AccountVerifier for protected XRPC group: ${api.name}`,
      }),
    );

  return makeProtection(verifier.value);
});

const mounted = new WeakMap<HttpRouter.HttpRouter, Set<string>>();

/**
 * Mount a group's endpoints under `/xrpc/` on an Effect `HttpRouter`.
 * Provide the Layer from {@link handlers} for the same group object.
 * Subscriptions require an HTTP adapter that supports WebSocket upgrades.
 *
 * **Details**
 *
 * Supply an {@link AccountVerifier} only for groups with protected routes.
 * The server captures the verifier when the Layer builds and checks each
 * protected request before reading its body.
 *
 * **Gotchas**
 *
 * Each NSID can appear only once on a router, even across groups. Trying
 * to mount a duplicate route causes a defect during Layer construction.
 *
 * **Example** (Mount a query that reads the authenticated account)
 *
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import { Xrpc, XrpcServer } from "effect-atproto";
 *
 * const account = Xrpc.query("com.example.account.whoAmI", {
 *   output: Xrpc.json(Schema.Struct({ did: Schema.String })),
 * });
 * const api = XrpcServer.group("account", account).requireAccount(account);
 * const handlers = XrpcServer.handlers(api, (builder) =>
 *   builder.handle(account, () =>
 *     Effect.map(XrpcServer.CurrentAccount, ({ did }) => ({ did })),
 *   ),
 * );
 *
 * const routes = (verify: XrpcServer.AccountVerifier["Service"]["verify"]) =>
 *   XrpcServer.layer(api).pipe(
 *     Layer.provide([handlers, Layer.succeed(XrpcServer.AccountVerifier, { verify })]),
 *   );
 * ```
 */
export const layer = <G extends GroupPolicy>(
  api: G,
): Layer.Layer<
  never,
  never,
  GroupHandlers<G> | HttpRouter.HttpRouter | RequiredVerifier<G>
> => {
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter;
      const registered = yield* groupHandlers(api);

      if (registered.group !== api)
        return yield* Effect.die(
          new BindingError({
            message: `Provided handlers for a different XRPC group: ${api.name}`,
          }),
        );

      const protect = yield* protectionFor(api);
      const names = mounted.get(router) ?? new Set<string>();

      const mountedNames = Arr.map(
        registered.routes,
        ({ endpoint }) => endpoint.nsid,
      );

      const duplicate = Arr.findFirst(mountedNames, (name) => names.has(name));

      if (Option.isSome(duplicate))
        return yield* Effect.die(
          new BindingError({
            message: `Duplicate XRPC route: ${duplicate.value}`,
          }),
        );

      mounted.set(router, new Set([...names, ...mountedNames]));

      return yield* router.addAll(
        Arr.map(registered.routes, (route) => {
          const { endpoint } = route;

          const unaryMethod = Predicate.isTagged(endpoint, "Procedure")
            ? "POST"
            : "GET";

          return HttpRouter.route(
            Predicate.isTagged(endpoint, "Subscription") ? "*" : unaryMethod,
            path(endpoint.nsid),
            mountRequest(route, protect),
          );
        }),
      );
    }),
  );
};

function mountRequest(
  route: Route<never>,
  protect?: ReturnType<typeof makeProtection>,
): Serve<never> {
  if ("serve" in route) return route.serve;

  if (!protect)
    return () =>
      Effect.die(
        new BindingError({
          message: `Missing AccountVerifier for ${route.endpoint.nsid}`,
        }),
      );

  return (request) => protect(request, route.authenticated);
}

class InvalidRequest extends Data.TaggedError("InvalidXrpcRequest")<{
  readonly cause?: unknown;
}> {}

const internalError = () =>
  HttpServerResponse.jsonUnsafe(
    { error: "InternalServerError" },
    { status: 500 },
  );

const serverFailure = (nsid: string, reason: string) =>
  Effect.logError(reason).pipe(
    Effect.annotateLogs({ nsid }),
    Effect.as(internalError()),
  );

interface DecodedRequest {
  params?: unknown;
  input?: unknown;
}

type UnaryBinding<A, R> = (
  request: DecodedRequest,
) => Effect.Effect<
  A,
  DeclaredError<string> | Stream.Error<Request["stream"]>,
  R
>;

type ErrorStatuses = {
  readonly errorStatus?: Readonly<Record<string, number>>;
};

// Each tuple keeps the descriptor, handler and options together when narrowing.
type Download<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
> = [
  endpoint: UnaryEndpoint<P, I, O> & {
    readonly output: Xrpc.Bytes<string>;
  },
  fn: UnaryBinding<OutgoingBytes<string, R>, R>,
  options?: ErrorStatuses,
];

type UnaryRegistration<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
> =
  | Download<P, I, O, R>
  | [
      endpoint: UnaryEndpoint<P, I, O> & { readonly output?: Xrpc.Json<O> },
      fn: UnaryBinding<
        HandlerOutput<{ readonly output?: Xrpc.Json<O> }, never>,
        R
      >,
      options?: ErrorStatuses,
    ];

type SubscriptionRegistration<P extends Schema.Top, M extends Schema.Top, R> = [
  endpoint: SubscriptionEndpoint<P, M>,
  fn: SubscriptionBinding<R>,
  options?: { readonly traceFrame?: SubscriptionFrameTrace<Xrpc.Subscription> },
];

type Registration<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  M extends Schema.Top,
  R,
> = UnaryRegistration<P, I, O, R> | SubscriptionRegistration<P, M, R>;

function isSubscription<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  M extends Schema.Top,
  R,
>(
  registration: Registration<P, I, O, M, R>,
): registration is SubscriptionRegistration<P, M, R> {
  return Predicate.isTagged(registration[0], "Subscription");
}

function isDownload<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
>(
  registration: UnaryRegistration<P, I, O, R>,
): registration is Download<P, I, O, R> {
  return Predicate.isTagged(registration[0].output, "Bytes");
}

const logDownloadFailure = (nsid: string) => (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause)
    ? Effect.void
    : Effect.logError("XRPC download stream failed", cause).pipe(
        Effect.annotateLogs({ nsid }),
      );

// A disconnect can close the request or body between pulls. Observe cleanup
// defects at each scope boundary without changing the exit seen by the host.
const downloadScope = (nsid: string) =>
  Effect.acquireRelease(Scope.make(), (scope, exit) =>
    Scope.close(scope, exit).pipe(Effect.tapCause(logDownloadFailure(nsid))),
  );

const loggedDownload = Effect.fnUntraced(function* <A, E, R>(
  nsid: string,
  body: Stream.Stream<A, E, R>,
) {
  const context = yield* Effect.context<R>();

  return Stream.fromPull(
    downloadScope(nsid).pipe(
      Effect.flatMap((scope) =>
        Stream.toPull(body.pipe(Stream.onError(logDownloadFailure(nsid)))).pipe(
          Effect.provideContext(Context.add(context, Scope.Scope, scope)),
        ),
      ),
    ),
  ).pipe(Stream.scoped);
});

function bind<
  P extends Schema.Top,
  I extends Schema.Top,
  O extends Schema.Top,
  R,
>(registration: UnaryRegistration<P, I, O, R>) {
  const [endpoint, , options] = registration;

  const statuses = new Map<string, number>(
    Rec.toEntries(options?.errorStatus ?? {}),
  );

  const issue = validateStatuses(endpoint, statuses);

  const { params, output } = endpoint;

  const input = Predicate.isTagged(endpoint, "Procedure")
    ? endpoint.input
    : undefined;

  const serve = Effect.fnUntraced(
    function* (request: Request) {
      const fields: DecodedRequest = {};

      if (params) {
        const query = yield* HttpServerRequest.ParsedSearchParams;
        fields.params = yield* decodeParams(params, query).pipe(
          Effect.mapError((cause) => new InvalidRequest({ cause })),
        );
      }

      if (input) {
        const contentType = request.headers["content-type"];
        const byteInput = Predicate.isTagged(input, "Bytes");

        const accepted = byteInput
          ? matchContentType(input.mediaType, contentType)
          : responseMediaType(contentType) === jsonMediaType;

        if (!accepted) {
          return HttpServerResponse.jsonUnsafe(
            { error: "UnsupportedMediaType" },
            { status: 415 },
          );
        }

        if (byteInput) {
          const contentLength = reportedContentLength(
            request.headers["content-length"],
          );

          const upload = { body: request.stream, contentType };
          fields.input =
            contentLength === undefined ? upload : { ...upload, contentLength };
        } else {
          fields.input = yield* request.json.pipe(
            Effect.flatMap(
              Schema.decodeEffect(Schema.toCodecJson(input.schema)),
            ),
            Effect.mapError((cause) => new InvalidRequest({ cause })),
          );
        }
      }

      if (isDownload(registration)) {
        const [download, run] = registration;
        const scope = yield* downloadScope(endpoint.nsid);
        const result = yield* run(fields).pipe(Scope.provide(scope));

        const decoded = yield* Effect.result(
          outgoingBytes(download.output.mediaType, result),
        );

        if (Result.isFailure(decoded))
          return yield* serverFailure(
            endpoint.nsid,
            "Invalid XRPC download metadata",
          );
        const { body, ...metadata } = decoded.success;

        return HttpServerResponse.stream(
          yield* loggedDownload(endpoint.nsid, body),
          metadata,
        );
      }

      const [buffered, run] = registration;
      const result = yield* run(fields);

      if (!buffered.output) return HttpServerResponse.empty({ status: 200 });

      return yield* Schema.encodeUnknownEffect(
        Schema.toCodecJson(buffered.output.schema),
      )(result).pipe(
        Effect.flatMap((body) => HttpServerResponse.json(body)),
        Effect.orDie,
      );
    },
    Effect.catchTags({
      InvalidXrpcRequest: () =>
        Effect.succeed(
          HttpServerResponse.jsonUnsafe(
            { error: "InvalidRequest" },
            { status: 400 },
          ),
        ),
      HttpServerError: () =>
        Effect.succeed(
          HttpServerResponse.jsonUnsafe(
            { error: "InvalidRequest" },
            { status: 400 },
          ),
        ),
      XrpcDeclaredError: ({ code, message }) => {
        const status = statuses.get(code);

        if (status === undefined)
          return serverFailure(endpoint.nsid, "Undeclared XRPC error");

        const body =
          message === undefined ? { error: code } : { error: code, message };

        return Effect.succeed(HttpServerResponse.jsonUnsafe(body, { status }));
      },
    }),
    Effect.catchDefect((defect) =>
      Effect.logError("XRPC handler defect", defect).pipe(
        Effect.annotateLogs({ nsid: endpoint.nsid }),
        Effect.as(internalError()),
      ),
    ),
  );

  // The HTTP host keeps the request scope through a streamed response.
  return {
    endpoint,
    issue,
    serve: Predicate.isTagged(output, "Bytes")
      ? serve
      : (request: Request) => Effect.scoped(serve(request)),
  };
}

type SubscriptionBinding<R> = (request: {
  readonly params?: unknown;
}) => Stream.Stream<
  Xrpc.SubscriptionMessage<Xrpc.Subscription>,
  DeclaredError<string>,
  R
>;

function bindSubscription<P extends Schema.Top, M extends Schema.Top, R>([
  endpoint,
  fn,
  options,
]: SubscriptionRegistration<P, M, R>) {
  const traceFrame = options?.traceFrame;

  const serve = Effect.fnUntraced(function* (request: Request) {
    if (request.method !== "GET") {
      return HttpServerResponse.jsonUnsafe(
        { error: "MethodNotAllowed" },
        { status: 405, headers: { allow: "GET" } },
      );
    }

    if (Text.toLowerCase(request.headers["upgrade"] ?? "") !== "websocket") {
      return HttpServerResponse.jsonUnsafe(
        { error: "UpgradeRequired" },
        { status: 426, headers: { upgrade: "websocket" } },
      );
    }

    const fields: DecodedRequest = {};

    if (endpoint.params) {
      const query = yield* HttpServerRequest.ParsedSearchParams;
      const params = yield* Effect.result(decodeParams(endpoint.params, query));

      if (Result.isFailure(params)) {
        return HttpServerResponse.jsonUnsafe(
          { error: "InvalidRequest" },
          { status: 400 },
        );
      }

      fields.params = params.success;
    }

    const upgraded = yield* Effect.result(request.upgrade);

    if (Result.isFailure(upgraded))
      return yield* serverFailure(endpoint.nsid, "XRPC socket upgrade failed");
    const socket = upgraded.success;
    yield* Effect.gen(function* () {
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;

      const internal = writeError("InternalServerError").pipe(
        Effect.orDie,
        Effect.flatMap(writer.write),
      );

      const send = Stream.suspend(() => fn(fields)).pipe(
        Stream.runForEach((message) => {
          const write = writeMessage(endpoint.message, message).pipe(
            Effect.flatMap(writer.write),
          );

          return traceFrame
            ? Effect.flatMap(traceFrame(message), (trace) =>
                Option.isSome(trace)
                  ? write.pipe(
                      Effect.withSpan(trace.value.name, {
                        attributes: trace.value.attributes,
                        kind: "producer",
                        parent: trace.value.parent,
                      }),
                    )
                  : write,
              )
            : write;
        }),
        Effect.catchTag("XrpcDeclaredError", ({ code, message }) =>
          endpoint.errors?.includes(code)
            ? writeError(code, message).pipe(Effect.flatMap(writer.write))
            : Effect.logError("Undeclared XRPC subscription error").pipe(
                Effect.annotateLogs({ nsid: endpoint.nsid }),
                Effect.andThen(internal),
              ),
        ),
        Effect.catchTag("XrpcFrameEncodingError", ({ message }) =>
          Effect.logError("XRPC frame encoding failed", message).pipe(
            Effect.annotateLogs({ nsid: endpoint.nsid }),
            Effect.andThen(internal),
          ),
        ),
        Effect.catchDefect((defect) =>
          Effect.logError("XRPC handler defect", defect).pipe(
            Effect.annotateLogs({ nsid: endpoint.nsid }),
            Effect.andThen(internal),
          ),
        ),
      );

      // Drain and ignore incoming messages. Peer close interrupts a waiting handler.
      yield* Effect.raceFirst(send, Effect.forever(reader.pull));
    }).pipe(
      Effect.scoped,
      Effect.catchTag("SocketError", ({ reason }) => {
        if (
          Predicate.isTagged(reason, "SocketCloseError") &&
          (reason.code === 1000 || reason.code === 1001 || reason.code === 1005)
        )
          return Effect.void;

        return Effect.logWarning("XRPC subscription socket failed").pipe(
          Effect.annotateLogs({ nsid: endpoint.nsid, reason: reason._tag }),
        );
      }),
    );

    return HttpServerResponse.empty({ status: 200 });
  });

  return { endpoint, serve, issue: Option.none<BindingError>() };
}
