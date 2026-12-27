/**
 * Serve XRPC queries, procedures and subscriptions with an Effect HTTP
 * router. Assemble the endpoints with {@link group} and implement them
 * together with {@link layer}.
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
 * import { Xrpc, XrpcServer } from "@effect-atproto/core";
 *
 * const greet = Xrpc.query("com.example.demo.greet", {
 *   params: Schema.Struct({ name: Schema.String }),
 *   output: Xrpc.json(Schema.Struct({ message: Schema.String })),
 * });
 * const demo = XrpcServer.group("demo", greet);
 * const routes = XrpcServer.layer(demo, (builder) =>
 *   builder.handle(greet, ({ params }) =>
 *     Effect.succeed({ message: `Hello, ${params.name}!` }),
 *   ),
 * );
 *
 * const app = HttpRouter.toWebHandler(
 *   routes.pipe(Layer.provide(HttpServer.layerServices)),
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
import { compileParams } from "./internal/queryParams.js";
import {
  type UnaryEndpoint,
  type SubscriptionEndpoint,
  isNsid,
  jsonMediaType,
  path,
  responseMediaType,
} from "./internal/xrpc.js";

// Spell out the default so libraries exporting a generic group's method
// can name it without importing the private Operation alias (TS2883).
/**
 * A named set of endpoints and their account requirements. Calling
 * `.requireAccount(endpoint)` returns a new group and leaves the original
 * policy unchanged. Use {@link RequireAccount} for the method itself.
 *
 * **Details**
 *
 * Protected handlers can read {@link CurrentAccount} after authentication.
 * The application still decides which operations that account may perform.
 *
 * A generic helper can use the second type argument to specify its endpoint
 * tuple. The third names the endpoints that already require an account and
 * defaults to `never` for a public group.
 *
 * **Gotchas**
 *
 * Pass the same descriptor object you gave {@link group}. A copy with the
 * same NSID fails the identity check. Only queries and procedures can
 * require an account.
 */
export interface Group<
  Name extends string = string,
  Endpoints extends ReadonlyArray<Operation> = ReadonlyArray<
    Xrpc.Query | Xrpc.Procedure | Xrpc.Subscription
  >,
  in out Protected extends Endpoint = never,
> {
  readonly name: Name;
  readonly endpoints: Endpoints;
  readonly protectedEndpoints: ReadonlyArray<Protected>;

  /**
   * Require authentication for this query or procedure. Repeating the
   * call for the same descriptor keeps one entry.
   */
  readonly requireAccount: RequireAccount<this>;
}

/**
 * The `requireAccount` method of a {@link Group}. It accepts one query or
 * procedure registered with that group. The returned group retains earlier
 * protections and adds the selected endpoint.
 *
 * **Example** (Pass a group's protection method to a helper)
 *
 * ```ts
 * import { Repo, XrpcServer } from "@effect-atproto/core";
 *
 * const api = XrpcServer.group("records", Repo.describeRepo, Repo.deleteRecord);
 * const protectWrites = (protect: XrpcServer.RequireAccount<typeof api>) =>
 *   protect(Repo.deleteRecord);
 *
 * const secured = protectWrites(api.requireAccount);
 * ```
 */
export type RequireAccount<G extends GroupPolicy> = <
  D extends G["endpoints"][number] & Endpoint,
>(
  endpoint: SingleOperation<D>,
) => Group<G["name"], G["endpoints"], ProtectedEndpoint<G> | D>;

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
    requireAccount: <D extends Endpoints[number] & Endpoint>(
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
 * The group name identifies it in configuration errors. Each endpoint
 * uses its NSID under `/xrpc/`. Register each NSID only once per router.
 *
 * **Example** (Group repository queries with a subscription)
 *
 * ```ts
 * import { Sync, XrpcServer } from "@effect-atproto/core";
 *
 * const sync = XrpcServer.group(
 *   "sync",
 *   Sync.getLatestCommit,
 *   Sync.getRepo,
 *   Sync.subscribeRepos,
 * );
 * ```
 */
export function group<
  const Name extends string,
  const Endpoints extends ReadonlyArray<Operation>,
>(name: Name, ...endpoints: Endpoints): Group<Name, Endpoints> {
  return makeGroup(name, endpoints, []);
}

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
 * import { XrpcServer } from "@effect-atproto/core";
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
 * import { XrpcServer } from "@effect-atproto/core";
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
 * import { Xrpc, XrpcServer } from "@effect-atproto/core";
 *
 * const read = Xrpc.query("com.example.notes.read", {
 *   params: Schema.Struct({ id: Schema.String }),
 *   output: Xrpc.json(Schema.Struct({ text: Schema.String })),
 *   errors: ["NoteNotFound"],
 * });
 * const notes = XrpcServer.group("notes", read);
 *
 * const routes = XrpcServer.layer(notes, (builder) =>
 *   builder.handle(read, ({ params }) =>
 *     params.id === "welcome"
 *       ? Effect.succeed({ text: "Welcome!" })
 *       : Effect.fail(XrpcServer.error("NoteNotFound")),
 *     { errorStatus: { NoteNotFound: 404 } },
 *   ),
 * );
 * ```
 */
export function error<const Code extends string>(
  code: Code,
  options?: { readonly message?: string },
): DeclaredError<Code> {
  return XrpcDeclaredError<Code>({ ...options, code });
}

type Response = HttpServerResponse.HttpServerResponse;

/**
 * The decoded URL parameters and input available to a handler for descriptor
 * `D`. A byte upload exposes a single-use stream for the current request.
 */
export type Request<D extends Operation> = D extends Operation
  ? Types.Simplify<HandlerRequest<D>>
  : never;

type UnaryHandler<D extends Endpoint, R, BodyR> = (
  request: Request<D>,
) => Effect.Effect<
  HandlerOutput<D, BodyR>,
  DeclaredError<ErrorCode<D>> | UploadReadError<D>,
  R
>;

type SubscriptionHandler<D extends Xrpc.Subscription, R> = (
  request: Request<D>,
) => Stream.Stream<Xrpc.SubscriptionMessage<D>, DeclaredError<ErrorCode<D>>, R>;

/**
 * A handler for one XRPC descriptor. A query or procedure returns an Effect,
 * while a subscription returns a Stream. The descriptor determines the
 * {@link Request}, success value and declared error codes.
 *
 * Use `R` for services the handler needs and `BodyR` for services used by
 * a streamed byte response. Supply application services to {@link layer}.
 *
 * **Example** (Extract a handler from a group)
 *
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Xrpc, XrpcServer } from "@effect-atproto/core";
 *
 * const echo = Xrpc.query("com.example.demo.echo", {
 *   params: Schema.Struct({ text: Schema.String }),
 *   output: Xrpc.json(Schema.String),
 * });
 * const reply: XrpcServer.Handler<typeof echo> = ({ params }) =>
 *   Effect.succeed(params.text);
 * ```
 */
export type Handler<
  D extends Operation,
  R = never,
  BodyR = never,
> = D extends Xrpc.Subscription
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

type RequestServices = HttpRouter.Provided | CurrentAccount;

type Serve<R> = Effect.Effect<Response, never, R | HttpRouter.Provided>;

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
    R | Exclude<RouteServices<D, HR | BodyR>, RequestServices>,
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
      R | Effect.Services<typeof binding.serve>,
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

class BindingError extends Data.TaggedError("XrpcBindingError")<{
  readonly message: string;
}> {}

function bindParams<P extends Schema.Top>(endpoint: {
  readonly nsid: string;
  readonly params?: P;
}) {
  const decode = endpoint.params ? compileParams(endpoint.params) : undefined;

  const issue =
    endpoint.params && !decode
      ? Option.some(
          new BindingError({
            message: `Expected flat XRPC URL parameters with fixed fields for ${endpoint.nsid}`,
          }),
        )
      : Option.none<BindingError>();

  return { decode, issue };
}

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
  const descriptors = new Map<string, Operation>();

  for (const endpoint of api.endpoints) {
    if (!isNsid(endpoint.nsid) || descriptors.has(endpoint.nsid))
      return new BindingError({
        message: `Invalid or duplicate XRPC binding: ${endpoint.nsid}`,
      });

    descriptors.set(endpoint.nsid, endpoint);
  }

  for (const route of registered) {
    if (Option.isSome(route.issue)) return route.issue.value;
    const { endpoint } = route;
    const authenticated = "authenticated" in route;

    // A cached builder can share descriptors with a group that has a different policy.
    if (authenticated !== protectedEndpoints.has(endpoint))
      return new BindingError({
        message: `Invalid account protection for ${endpoint.nsid}`,
      });

    if (descriptors.get(endpoint.nsid) !== endpoint) {
      return new BindingError({
        message: `Invalid or duplicate XRPC binding: ${endpoint.nsid}`,
      });
    }

    descriptors.delete(endpoint.nsid);
  }

  if (descriptors.size > 0)
    return new BindingError({
      message: `Missing XRPC handlers for ${api.name}`,
    });

  return undefined;
}

const protectionFor = Effect.fnUntraced(function* (api: GroupPolicy) {
  if (api.protectedEndpoints.length === 0) return undefined;

  const verifier = yield* Effect.serviceOption(AccountVerifier);

  if (Option.isNone(verifier))
    return yield* Effect.die(
      new BindingError({
        message: `Provide AccountVerifier for protected XRPC group: ${api.name}`,
      }),
    );

  return Effect.fn("RequireAccount.protect")(
    function* (serve: Serve<CurrentAccount>) {
      const request = yield* HttpServerRequest.HttpServerRequest;

      return yield* verifier.value
        .verify({
          method: request.method,
          target: request.url,
          headers: request.headers,
        })
        .pipe(
          Effect.matchEffect({
            onFailure: (failure) =>
              Effect.succeed(
                Predicate.isTagged(failure, "XrpcAccountChallenge")
                  ? renderChallenge(failure)
                  : unavailable(failure.nonce),
              ),
            onSuccess: ({ account, nonce }) =>
              serve.pipe(
                Effect.provideService(CurrentAccount, account),
                Effect.map(HttpServerResponse.setHeaders(authHeaders(nonce))),
                Effect.catchDefect(() => Effect.succeed(unavailable(nonce))),
              ),
          }),
        );
    },
    Effect.catchDefect(() => Effect.succeed(unavailable())),
  );
});

const mounted = new WeakMap<HttpRouter.HttpRouter, Set<string>>();

/**
 * Mount a group on an Effect HTTP router. Chain `.handle` once per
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
 * The router supplies the request, matched route, parsed search parameters
 * and request scope. Supply other handler and schema dependencies to this layer.
 * Call `.requireAccount(endpoint)` for every handler or
 * codec that uses {@link CurrentAccount}. Only groups with protected routes
 * require an {@link AccountVerifier}. The Layer captures it once and checks
 * each protected request before decoding its body.
 *
 * **Gotchas**
 *
 * Choose a concrete group and its protection policy before registration.
 * Missing handlers, duplicate NSIDs on one router, invalid status mappings
 * and unsupported URL parameter schemas cause defects when the Layer builds.
 * The encoded parameters must be a flat struct with fixed fields as
 * described by {@link Xrpc.query}. Subscriptions require
 * an HTTP adapter that supports WebSocket upgrades.
 *
 * **Example** (Send a ready event when a subscriber connects)
 *
 * ```ts
 * import { Schema, Stream } from "effect";
 * import { Xrpc, XrpcServer } from "@effect-atproto/core";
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
 * const routes = XrpcServer.layer(demo, (builder) =>
 *   builder.handle(events, () => Stream.make(ready)),
 * );
 * ```
 *
 * **Example** (Mount a query that reads the authenticated account)
 *
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import { Xrpc, XrpcServer } from "@effect-atproto/core";
 *
 * const account = Xrpc.query("com.example.account.whoAmI", {
 *   output: Xrpc.json(Schema.Struct({ did: Schema.String })),
 * });
 * const api = XrpcServer.group("account", account).requireAccount(account);
 * const routes = XrpcServer.layer(api, (builder) =>
 *   builder.handle(account, () =>
 *     Effect.map(XrpcServer.CurrentAccount, ({ did }) => ({ did })),
 *   ),
 * );
 *
 * const authenticated = (verify: XrpcServer.AccountVerifier["Service"]["verify"]) =>
 *   routes.pipe(
 *     Layer.provide(Layer.succeed(XrpcServer.AccountVerifier, { verify })),
 *   );
 * ```
 */
export function layer<G extends GroupPolicy, R>(
  api: G & (Types.IsUnion<G> extends true ? never : G),
  build: (
    builder: HandlerBuilder<
      G["endpoints"][number],
      ProtectedEndpoint<G>,
      never
    >,
  ) => HandlerBuilder<never, ProtectedEndpoint<G>, Exclude<R, RequestServices>>,
): Layer.Layer<
  never,
  never,
  HttpRouter.HttpRouter | RequiredVerifier<G> | Exclude<R, Scope.Scope>
> {
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const dependencies = yield* Effect.context<R>();

      // Never shadow the router's request services with the layer's context.
      const context = Context.omit(
        CurrentAccount,
        Scope.Scope,
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.ParsedSearchParams,
        HttpRouter.RouteContext,
      )(dependencies);

      const protectedEndpoints = new Set<Operation>(api.protectedEndpoints);

      const registered = build(
        new HandlerBuilder<G["endpoints"][number], ProtectedEndpoint<G>, never>(
          protectedEndpoints,
          [],
        ),
      )[routes];

      const issue = validateGroup(api, registered, protectedEndpoints);

      if (issue) return yield* Effect.die(issue);

      const router = yield* HttpRouter.HttpRouter;
      const protect = yield* protectionFor(api);
      const names = mounted.get(router) ?? new Set<string>();

      const mountedNames = Arr.map(registered, ({ endpoint }) => endpoint.nsid);

      const duplicate = Arr.findFirst(mountedNames, (name) => names.has(name));

      if (Option.isSome(duplicate))
        return yield* Effect.die(
          new BindingError({
            message: `Duplicate XRPC route: ${duplicate.value}`,
          }),
        );

      mounted.set(router, new Set([...names, ...mountedNames]));

      function mountRequest(
        route: Route<Exclude<R, RequestServices>>,
      ): Serve<never> {
        if ("serve" in route)
          return Effect.provideContext(route.serve, context);

        if (!protect)
          return Effect.die(
            new BindingError({
              message: `Missing AccountVerifier for ${route.endpoint.nsid}`,
            }),
          );

        return protect(Effect.provideContext(route.authenticated, context));
      }

      return yield* router.addAll(
        Arr.map(registered, (route) => {
          const { endpoint } = route;

          const unaryMethod = Predicate.isTagged(endpoint, "Procedure")
            ? "POST"
            : "GET";

          return HttpRouter.route(
            Predicate.isTagged(endpoint, "Subscription") ? "*" : unaryMethod,
            path(endpoint.nsid),
            mountRequest(route),
          );
        }),
      );
    }),
  );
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
  | DeclaredError<string>
  | Stream.Error<HttpServerRequest.HttpServerRequest["stream"]>,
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
  fn: UnaryBinding<OutgoingBytes<R>, R>,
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

  const params = bindParams(endpoint);

  const issue = Option.orElse(params.issue, () =>
    validateStatuses(endpoint, statuses),
  );

  const { output } = endpoint;

  const input = Predicate.isTagged(endpoint, "Procedure")
    ? endpoint.input
    : undefined;

  const serve = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const fields: DecodedRequest = {};

    if (params.decode) {
      const query = yield* HttpServerRequest.ParsedSearchParams;
      fields.params = yield* params
        .decode(query)
        .pipe(Effect.mapError((cause) => new InvalidRequest({ cause })));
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
          Effect.flatMap(Schema.decodeEffect(Schema.toCodecJson(input.schema))),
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
  }).pipe(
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
    serve: Predicate.isTagged(output, "Bytes") ? serve : Effect.scoped(serve),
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
  const params = bindParams(endpoint);

  const serve = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;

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

    if (params.decode) {
      const query = yield* HttpServerRequest.ParsedSearchParams;
      const decoded = yield* Effect.result(params.decode(query));

      if (Result.isFailure(decoded)) {
        return HttpServerResponse.jsonUnsafe(
          { error: "InvalidRequest" },
          { status: 400 },
        );
      }

      fields.params = decoded.success;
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

  return { endpoint, serve, issue: params.issue };
}
