/**
 * Implements a shared XRPC group in two layers. Use {@link handlers} to
 * register typed implementations and {@link layer} to mount them on an Effect router.
 */
/* oxlint-disable effecttsgo/any-unknown-in-error-context -- The router interprets erased schemas. The handler Layer tracks their concrete requirements. */
import {
  Array as Arr,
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
} from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { CurrentAccount, RequireAccount } from "./RequireAccount.js";
import type * as Xrpc from "./Xrpc.js";
import type * as XrpcGroup from "./XrpcGroup.js";
import type {
  Endpoint,
  ErrorCode,
  HandlerOutput,
  HandlerRequest,
  Operation,
  ServerServices,
  SubscriptionFrameTrace,
  SubscriptionServerServices,
  UploadReadError,
} from "./XrpcTypes.js";
import {
  matchContentType,
  outgoingBytes,
  reportedContentLength,
} from "./internal/bytes.js";
import { writeError, writeMessage } from "./internal/eventStream.js";
import { decodeParams } from "./internal/queryParams.js";
import {
  isNsid,
  jsonMediaType,
  path,
  responseMediaType,
} from "./internal/xrpc.js";

/**
 * A declared endpoint failure produced by a handler. The server binding
 * supplies the HTTP status for this code.
 */
export interface DeclaredError<Code extends string> {
  readonly _tag: "XrpcDeclaredError";
  readonly code: Code;
  readonly message?: string;
}

interface DeclaredErrorConstructor extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: DeclaredError<this["A"] & string>;
}

const { XrpcDeclaredError } = Data.taggedEnum<DeclaredErrorConstructor>();

/**
 * Construct a failure value for a code declared by the endpoint. Return it
 * from the handler with `Effect.fail`.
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

type UnprotectedAccount<D extends Operation, Protected, R> = [D] extends [
  Protected,
]
  ? never
  : CurrentAccount extends RouteServices<D, R>
    ? D["nsid"]
    : never;

interface Route<R> {
  readonly endpoint: Operation;
  readonly serve: (
    request: Request,
  ) => Effect.Effect<
    Response,
    never,
    R | SearchParams | CurrentAccount | Scope.Scope
  >;
}

const remaining = Symbol("remaining");
const routes = Symbol("routes");
const missingAccountMiddleware = Symbol("missingAccountMiddleware");

class HandlerBuilder<
  Remaining extends Operation,
  Protected extends Endpoint,
  R,
  MissingAccountMiddleware extends string = never,
> {
  declare readonly [remaining]: Remaining;
  declare readonly [missingAccountMiddleware]: MissingAccountMiddleware;
  readonly [routes]: ReadonlyArray<Route<R>>;

  constructor(registered: ReadonlyArray<Route<R>>) {
    this[routes] = registered;
  }

  /**
   * Implement an endpoint in the group. Unary handlers return an `Effect` and
   * bind declared errors to HTTP statuses. Subscription handlers return a
   * `Stream` and send declared errors as terminal WebSocket messages.
   * A handler using `CurrentAccount` needs `RequireAccount` on this endpoint.
   */
  handle<D extends Remaining, HR, BodyR = never>(
    endpoint: D,
    fn: Handler<NoInfer<D>, HR, BodyR>,
    ...options: Statuses<NoInfer<D>>
  ): HandlerBuilder<
    Exclude<Remaining, D>,
    Protected,
    R | Exclude<RouteServices<D, HR | BodyR>, Scope.Scope | CurrentAccount>,
    MissingAccountMiddleware | UnprotectedAccount<D, Protected, HR | BodyR>
  > {
    const configuration = options[0];

    const mappings: Readonly<Record<string, number>> =
      configuration && "errorStatus" in configuration
        ? configuration.errorStatus
        : {};

    const status = new Map(Rec.toEntries(mappings));
    const subscription = Predicate.isTagged(endpoint, "Subscription");

    if (!subscription) validateStatuses(endpoint, status);

    const route = subscription
      ? // SAFETY: The descriptor selects the subscription signature at the public boundary.
        bindSubscription(
          endpoint,
          fn as ErasedSubscriptionHandler,
          configuration && "traceFrame" in configuration
            ? configuration.traceFrame
            : undefined,
        )
      : // SAFETY: The descriptor selects the unary signature at the public boundary.
        bind(endpoint, fn as ErasedUnaryHandler, status);

    return new HandlerBuilder<
      Exclude<Remaining, D>,
      Protected,
      R | Exclude<RouteServices<D, HR | BodyR>, Scope.Scope | CurrentAccount>,
      MissingAccountMiddleware | UnprotectedAccount<D, Protected, HR | BodyR>
    >([
      ...this[routes],
      // SAFETY: The builder tracks the requirements of the selected binding separately from request-local services.
      route as Route<
        Exclude<RouteServices<D, HR | BodyR>, Scope.Scope | CurrentAccount>
      >,
    ]);
  }
}

type Group = XrpcGroup.Group;

type Protected<G extends Group> = G["protectedEndpoints"][number];

type Middleware<G extends Group> = [Protected<G>] extends [never]
  ? never
  : RequireAccount;

interface GroupHandlers<G extends Group> {
  readonly "effect-atproto/XrpcServer/Handlers": G;
}

interface RegisteredGroup {
  readonly group: Group;
  readonly routes: ReadonlyArray<Route<never>>;
}

const groupHandlers = <G extends Group>(group: G) =>
  Context.Service<GroupHandlers<G>, RegisteredGroup>(
    `effect-atproto/XrpcServer/${group.name}`,
  );

function validateStatuses(
  endpoint: Endpoint,
  statuses: ReadonlyMap<string, unknown>,
): asserts statuses is ReadonlyMap<string, number> {
  const codes = new Set(endpoint.errors);

  for (const code of codes) {
    if (!statuses.has(code))
      throw new TypeError(`Missing HTTP status for ${endpoint.nsid}: ${code}`);
  }

  for (const [code, status] of statuses) {
    if (
      !codes.has(code) ||
      typeof status !== "number" ||
      !Number.isInteger(status) ||
      status < 400 ||
      status > 599
    ) {
      throw new TypeError(
        `Invalid HTTP error binding for ${endpoint.nsid}: ${code}`,
      );
    }
  }
}

function validateGroup(
  group: Group,
  registered: ReadonlyArray<Route<unknown>>,
) {
  const names = new Set<string>();
  const descriptors = new Set(group.endpoints);

  for (const { endpoint } of registered) {
    if (
      !descriptors.delete(endpoint) ||
      !isNsid(endpoint.nsid) ||
      names.has(endpoint.nsid)
    ) {
      throw new TypeError(
        `Invalid or duplicate XRPC binding: ${endpoint.nsid}`,
      );
    }

    names.add(endpoint.nsid);
  }

  if (descriptors.size > 0)
    throw new TypeError(`Missing XRPC handlers for ${group.name}`);
}

/**
 * Provide a group's implementations. Chain `.handle` until every descriptor is
 * implemented, then provide the Layer to {@link layer}. Handler and schema
 * services are supplied to this Layer, while each request owns its own scope.
 */
export const handlers = <G extends Group, R>(
  group: G,
  build: (
    builder: HandlerBuilder<G["endpoints"][number], Protected<G>, never>,
  ) => HandlerBuilder<never, Protected<G>, R>,
) =>
  Layer.effect(
    groupHandlers(group),
    Effect.gen(function* () {
      const dependencies = yield* Effect.context<R>();

      // SAFETY: The builder has already excluded the request-local account and scope from the Layer requirements.
      const context = Context.omit(
        CurrentAccount,
        Scope.Scope,
      )(dependencies) as Context.Context<R>;

      const registered = build(
        new HandlerBuilder<G["endpoints"][number], Protected<G>, never>([]),
      )[routes];

      validateGroup(group, registered);

      return {
        group,
        routes: Arr.map(registered, ({ endpoint, serve }) => ({
          endpoint,
          serve: (request: Request) =>
            serve(request).pipe(Effect.provideContext(context)),
        })),
      };
    }),
  );

const mounted = new WeakMap<HttpRouter.HttpRouter, Set<string>>();

/**
 * Mount a group's unary and WebSocket paths on the application's Effect
 * `HttpRouter`. Provide the implementation created with {@link handlers}.
 */
export const layer = <G extends Group>(
  group: G,
): Layer.Layer<
  never,
  never,
  GroupHandlers<G> | HttpRouter.HttpRouter | Middleware<G>
> => {
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter;
      const registered = yield* groupHandlers(group);

      if (registered.group !== group)
        return yield* Effect.die(
          `Provided handlers for a different XRPC group: ${group.name}`,
        );

      const protectedEndpoints = new Set<Operation>(group.protectedEndpoints);

      const requireAccount = yield* protectedEndpoints.size === 0
        ? Effect.undefined
        : Effect.serviceOption(RequireAccount).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.die(
                    `Provide RequireAccount.layer for protected XRPC group: ${group.name}`,
                  ),
                onSome: Effect.succeed,
              }),
            ),
          );

      yield* Effect.sync(() => {
        const names = mounted.get(router) ?? new Set<string>();

        for (const { endpoint } of registered.routes) {
          if (names.has(endpoint.nsid)) {
            throw new TypeError(`Duplicate XRPC route: ${endpoint.nsid}`);
          }
        }

        for (const { endpoint } of registered.routes) names.add(endpoint.nsid);
        mounted.set(router, names);
      });
      yield* router.addAll(
        Arr.map(registered.routes, ({ endpoint, serve }) => {
          const unaryMethod = Predicate.isTagged(endpoint, "Procedure")
            ? "POST"
            : "GET";

          return HttpRouter.route(
            Predicate.isTagged(endpoint, "Subscription") ? "*" : unaryMethod,
            path(endpoint.nsid),
            mountRequest(endpoint, serve, protectedEndpoints, requireAccount),
          );
        }),
      );
    }),
  );
};

function mountRequest(
  endpoint: Operation,
  serve: Route<never>["serve"],
  protectedEndpoints: ReadonlySet<Operation>,
  requireAccount: typeof RequireAccount.Service | undefined,
): (
  request: Request,
) => Effect.Effect<Response, never, SearchParams | Scope.Scope> {
  if (requireAccount && protectedEndpoints.has(endpoint)) {
    return (request) =>
      requireAccount.protect(
        {
          method: request.method,
          target: request.url,
          headers: request.headers,
        },
        Effect.suspend(() => serve(request)),
      );
  }

  // SAFETY: The handler builder rejects CurrentAccount requirements on public endpoints.
  return serve as (
    request: Request,
  ) => Effect.Effect<Response, never, SearchParams | Scope.Scope>;
}

class InvalidRequest extends Data.TaggedError("InvalidXrpcRequest")<{
  readonly cause?: unknown;
}> {}

const internalError = () =>
  HttpServerResponse.jsonUnsafe(
    { error: "InternalServerError" },
    { status: 500 },
  );

interface DecodedRequest {
  params?: unknown;
  input?: unknown;
}

type ErasedUnaryHandler = (
  request: DecodedRequest,
) => Effect.Effect<
  unknown,
  DeclaredError<string> | Stream.Error<Request["stream"]>,
  unknown
>;

function bind(
  endpoint: Endpoint,
  fn: ErasedUnaryHandler,
  statuses: ReadonlyMap<string, number>,
): Route<unknown> {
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

      const result = yield* fn(fields);

      if (!output) return HttpServerResponse.empty({ status: 200 });

      if (Predicate.isTagged(output, "Bytes")) {
        const bytes = outgoingBytes(output.mediaType, result);

        if (!bytes) return internalError();
        const context = yield* Effect.context<unknown>();

        return HttpServerResponse.stream(
          Stream.provideContext(bytes.body, context),
          {
            contentType: bytes.contentType,
            contentLength: bytes.contentLength,
          },
        );
      }

      return yield* Schema.encodeUnknownEffect(
        Schema.toCodecJson(output.schema),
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

        if (status === undefined) return Effect.succeed(internalError());

        const body =
          message === undefined ? { error: code } : { error: code, message };

        return Effect.succeed(HttpServerResponse.jsonUnsafe(body, { status }));
      },
    }),
    Effect.catchDefect(() => Effect.succeed(internalError())),
  );

  // The HTTP host keeps the request scope through a streamed response.
  return {
    endpoint,
    serve: Predicate.isTagged(output, "Bytes")
      ? serve
      : (request: Request) => Effect.scoped(serve(request)),
  };
}

type ErasedSubscriptionHandler = (request: {
  readonly params?: unknown;
}) => Stream.Stream<
  Xrpc.SubscriptionMessage<Xrpc.Subscription>,
  DeclaredError<string>,
  unknown
>;

function bindSubscription(
  endpoint: Xrpc.Subscription,
  fn: ErasedSubscriptionHandler,
  traceFrame: SubscriptionFrameTrace<Xrpc.Subscription> | undefined,
): Route<unknown> {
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

    if (Result.isFailure(upgraded)) return internalError();
    const socket = upgraded.success;
    yield* Effect.gen(function* () {
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;

      const send = Stream.suspend(() => fn(fields)).pipe(
        Stream.runForEach((message) => {
          const write = writeMessage(endpoint, message).pipe(
            Effect.flatMap(writer.write),
          );

          return traceFrame
            ? Effect.flatMap(traceFrame(message), (trace) =>
                trace
                  ? write.pipe(
                      Effect.withSpan(trace.name, {
                        attributes: trace.attributes,
                        kind: "producer",
                        parent: trace.parent,
                      }),
                    )
                  : write,
              )
            : write;
        }),
        Effect.catchTags({
          XrpcDeclaredError: ({ code, message }) =>
            endpoint.errors?.includes(code)
              ? writer.write(writeError(code, message))
              : writer.write(writeError("InternalServerError")),
          XrpcFrameEncodingError: () =>
            writer.write(writeError("InternalServerError")),
        }),
        Effect.catchDefect(() =>
          writer.write(writeError("InternalServerError")),
        ),
      );

      // Drain and ignore incoming messages. Peer close interrupts a waiting handler.
      yield* Effect.raceFirst(send, Effect.forever(reader.pull));
    }).pipe(
      Effect.scoped,
      Effect.catchTag("SocketError", () => Effect.void),
    );

    return HttpServerResponse.empty({ status: 200 });
  });

  return { endpoint, serve };
}
