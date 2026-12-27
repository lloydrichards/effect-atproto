import type {
  HandleResolver,
  OAuthSession,
} from "@atproto/oauth-client-browser";
import { Identity, Syntax, XrpcClient } from "@effect-atproto/core";
import {
  createRecord,
  deleteRecord,
  putRecord,
  PostWriteScope,
  PostCollection,
  TextPost,
  type PostCreated,
} from "@repo/domain/Post";
import type { TimelinePost } from "@repo/domain/Timeline";
import {
  Array as Arr,
  Context,
  Data,
  DateTime,
  Effect,
  Layer,
  Option,
  Predicate,
  Ref,
  Schema,
  Scope,
  String as Text,
  Tracer,
} from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Browser, BrowserFailure, previewCallback } from "./PreviewTransport";
import { accounts, browserRequest, BrowserXrpc } from "./services";

const scope = "atproto " + PostWriteScope;
const decodePost = Schema.decodeUnknownEffect(TextPost);

const failed = (message: string) => (cause: unknown) =>
  new BrowserFailure({ message, cause });

const findAccount = (handle: string) =>
  Arr.findFirst(accounts, (account) => account.handle === handle);

const development = { allowDevelopment: true } as const;

class IdentityMismatch extends Data.TaggedError("LocalIdentityMismatch")<{
  readonly handle: string;
}> {}

class AuthenticatedRequestFailed extends Data.TaggedError(
  "AuthenticatedRequestFailed",
)<{ readonly cause: unknown }> {}

const sampledTraceParent =
  /^00-((?!0{32})[a-f0-9]{32})-((?!0{16})[a-f0-9]{16})-01$/u;

type Fetch = typeof FetchHttpClient.Fetch.Service;

type ProvideBrowser = <A, E>(
  effect: Effect.Effect<A, E, XrpcClient.Client | Browser>,
) => Effect.Effect<A, E>;

function tracedResourceFetch(previewFetch: Fetch, provide: ProvideBrowser) {
  const send: Fetch = (resource, init) => {
    // The browser client can pass either a Request or a URL with fetch options.
    const input = new Request(resource, init);
    const url = new URL(input.url);

    if (
      input.method !== "POST" ||
      url.pathname !== "/xrpc/" + createRecord.nsid ||
      !Arr.some(accounts, ({ origin }) => origin === url.origin)
    )
      return previewFetch(input);

    const matches = sampledTraceParent.exec(
      input.headers.get("traceparent") ?? "",
    );

    const traceId = matches?.[1];
    const spanId = matches?.[2];

    if (!traceId || !spanId) return previewFetch(input);

    const parent = Tracer.externalSpan({ traceId, spanId });

    const attempt = provide(
      Effect.useSpan(
        "BrowserLogin.requestAttempt",
        {
          parent,
          kind: "client",
          attributes: {
            "http.request.method": input.method,
            "xrpc.nsid": createRecord.nsid,
          },
        },
        (span) => {
          const sendAttempt = () => {
            const headers = new Headers(input.headers);

            headers.set("traceparent", `00-${span.traceId}-${span.spanId}-01`);
            headers.set(
              "b3",
              `${span.traceId}-${span.spanId}-1-${parent.spanId}`,
            );

            return previewFetch(input, { headers });
          };

          return Effect.tryPromise({
            try: sendAttempt,
            catch: (cause) => new AuthenticatedRequestFailed({ cause }),
          }).pipe(
            Effect.tap((response) =>
              Effect.sync(() => {
                span.attribute("http.response.status_code", response.status);

                if (
                  response.status === 401 &&
                  response.headers.get("WWW-Authenticate") ===
                    'DPoP error="use_dpop_nonce"'
                )
                  span.attribute("atproto.auth.challenge", "nonce_required");
              }),
            ),
          );
        },
      ),
    );

    return Effect.runPromise(attempt);
  };

  return send;
}

const resolveLocalHandle = Effect.fn("BrowserLogin.resolveLocalHandle")(
  function* (handle: string) {
    const account = findAccount(handle);

    if (
      Predicate.isTagged(account, "None") ||
      !Schema.is(Syntax.Handle)(handle)
    )
      return Option.none();

    const { fetch: previewFetch } = yield* Browser;
    const { origin } = account.value;

    const response = yield* XrpcClient.query(Identity.resolveHandle, {
      origin,
      params: { handle },
    }).pipe(
      browserRequest({}),
      Effect.provideService(FetchHttpClient.Fetch, previewFetch),
      Effect.asSome,
      Effect.catchTag("XrpcRemoteError", (error) =>
        error.reason.code === "HandleNotFound"
          ? Effect.succeedNone
          : Effect.fail(error),
      ),
    );

    if (Option.isNone(response)) return Option.none();

    const parsed = Identity.parseWebDid(response.value.did, development);

    if (Option.isNone(parsed) || parsed.value.url.origin !== origin)
      return yield* new IdentityMismatch({ handle });

    return Option.some(parsed.value.did);
  },
);

// The OAuth peer invokes these two callbacks outside the Effect runtime.
function oauthAdapters(previewFetch: Fetch, provide: ProvideBrowser) {
  const handleResolver: HandleResolver = {
    resolve: (handle, options) => {
      const lookup = provide(resolveLocalHandle(handle)).pipe(
        Effect.map(Option.getOrNull),
      );

      const cancellation = options?.signal
        ? { signal: options.signal }
        : undefined;

      return Effect.runPromise(lookup, cancellation);
    },
  };

  return {
    handleResolver,
    fetch: import.meta.env.VITE_POST_TRACE
      ? tracedResourceFetch(previewFetch, provide)
      : previewFetch,
  };
}

const BrowserIdentity = Layer.unwrap(
  Effect.map(Effect.context<XrpcClient.Client | Browser>(), (context) =>
    Identity.Resolver.layer({
      ...development,
      lookupHandle: (handle) =>
        resolveLocalHandle(handle).pipe(
          Effect.provideContext(context),
          Effect.mapError(
            (cause) =>
              new Identity.ResolutionError({
                identifier: handle,
                reason: "transport",
                cause,
              }),
          ),
        ),
    }),
  ),
).pipe(Layer.provide([BrowserXrpc, FetchHttpClient.layer]));

/** The verified account selected for the demo's writes. */
export const SessionAccount = Schema.Struct({
  handle: Schema.String,
  did: Schema.String,
});

/** The display handle and DID of the verified session. */
export type SessionAccount = typeof SessionAccount.Type;

const finishWrite = <A>(
  request: Effect.Effect<
    A,
    XrpcClient.UnaryError | XrpcClient.SessionTransportError
  >,
  propagate = false,
) =>
  request.pipe(
    Effect.provideService(HttpClient.TracerPropagationEnabled, propagate),
    Effect.timeout("8 seconds"),
    Effect.mapError((error) => {
      if (Predicate.isTagged(error, "XrpcRemoteError")) {
        if (error.status === 401 || error.status === 403)
          return new BrowserFailure({
            message:
              "Sign in again to grant this account permission to write posts.",
            cause: error,
          });

        if (error.reason.code === "InvalidSwap")
          return new BrowserFailure({
            message:
              "This post has changed. Cancel and reopen it to use the latest version.",
            cause: error,
          });
      }

      return new BrowserFailure({
        message:
          "The write could not be confirmed. Check the timeline before trying again.",
        cause: error,
      });
    }),
  );

const denyWrite = Effect.fn("BrowserLogin.denyWrite")(() =>
  Effect.fail(new BrowserFailure({ message: "This viewer is read-only." })),
);

/**
 * Manage the Effect UI composer's active account and send its authorized writes.
 * The official browser client owns persistence and OAuth token exchange.
 */
export class BrowserLogin extends Context.Service<
  BrowserLogin,
  {
    readonly restore: Effect.Effect<
      Option.Option<SessionAccount>,
      BrowserFailure
    >;
    readonly select: (
      handle: string,
    ) => Effect.Effect<Option.Option<SessionAccount>, BrowserFailure>;
    readonly begin: (handle: string) => Effect.Effect<void, BrowserFailure>;
    readonly publish: (
      handle: string,
      text: string,
    ) => Effect.Effect<PostCreated, BrowserFailure>;
    readonly edit: (
      post: TimelinePost,
      text: string,
    ) => Effect.Effect<void, BrowserFailure>;
    readonly remove: (
      post: TimelinePost,
    ) => Effect.Effect<void, BrowserFailure>;
  }
>()("@repo/client/BrowserLogin") {
  /** Avoid initializing the loopback OAuth client on the hosted viewer. */
  static readonly readOnly = Layer.succeed(
    BrowserLogin,
    BrowserLogin.of({
      restore: Effect.succeedNone,
      select: Effect.fn("BrowserLogin.select")(() => Effect.succeedNone),
      begin: denyWrite,
      publish: denyWrite,
      edit: denyWrite,
      remove: denyWrite,
    }),
  );

  private static readonly make = Effect.gen(function* () {
    const identityResolver = yield* Identity.Resolver;
    const browser = yield* Browser;

    const previewFetch = browser.fetch;

    const adapters = oauthAdapters(
      previewFetch,
      Effect.provideContext(
        yield* Effect.context<XrpcClient.Client | Browser>(),
      ),
    );

    const active = yield* Ref.make(
      Option.none<{
        readonly handle: string;
        readonly session: OAuthSession;
      }>(),
    );

    // Share one lazy client for the lifetime of this layer. A slow OAuth
    // download must not delay hydration of the public timeline.
    const owner = yield* Effect.scope;

    const oauth = yield* Effect.cached(
      Effect.tryPromise({
        try: () => import("@atproto/oauth-client-browser"),
        catch: failed("Couldn’t load browser sign-in."),
      }).pipe(
        Effect.flatMap(
          ({ BrowserOAuthClient, buildAtprotoLoopbackClientMetadata }) =>
            Effect.acquireRelease(
              Effect.try({
                try: () =>
                  new BrowserOAuthClient({
                    allowHttp: true,
                    clientMetadata: buildAtprotoLoopbackClientMetadata({
                      redirect_uris: [
                        new URL(previewCallback ?? browser.origin).href,
                      ],
                      scope,
                    }),
                    ...adapters,
                  }),
                catch: failed("Couldn’t initialize browser sign-in."),
              }),
              (client) =>
                Effect.tryPromise({
                  try: () => client.dispose(),
                  catch: failed("Couldn’t close browser sign-in."),
                }).pipe(Effect.catch(Effect.logWarning)),
            ),
        ),
        Scope.provide(owner),
      ),
    );

    const activate = Effect.fn("BrowserLogin.activate")(function* (
      session: OAuthSession,
    ) {
      const webDid = Identity.parseWebDid(session.did, development);

      if (
        Option.isNone(webDid) ||
        !Arr.some(accounts, ({ origin }) => webDid.value.url.origin === origin)
      )
        return yield* new BrowserFailure({
          message: "The signed-in account is outside this demo.",
        });

      const identity = yield* identityResolver
        .resolveDid(session.did)
        .pipe(
          Effect.provideService(FetchHttpClient.Fetch, previewFetch),
          Effect.mapError(failed("Couldn’t verify the signed-in account.")),
        );

      if (previewCallback) yield* browser.saveAccount(session.did);
      yield* Ref.set(active, Option.some({ handle: identity.handle, session }));

      return Option.some({ handle: identity.handle, did: session.did });
    });

    const restore = Effect.gen(function* () {
      const client = yield* oauth;

      const failure = failed(
        "Couldn’t finish sign-in. Choose an account to try again.",
      );

      if (!previewCallback) {
        const result = yield* Effect.tryPromise({
          try: () => client.init(),
          catch: failure,
        });

        return result ? yield* activate(result.session) : Option.none();
      }

      const params = yield* Effect.try({
        try: () => client.readCallbackParams(),
        catch: failure,
      });

      if (params) {
        const result = yield* Effect.tryPromise({
          try: () =>
            client.initCallback(params, client.clientMetadata.redirect_uris[0]),
          catch: failure,
        });

        return yield* activate(result.session);
      }

      const did = yield* browser.readAccount;

      if (!did) return Option.none();

      const session = yield* Effect.tryPromise({
        try: () => client.restore(did),
        catch: failure,
      });

      return yield* activate(session);
    });

    const select = Effect.fn("BrowserLogin.select")(function* (handle: string) {
      const saved = yield* Ref.get(active);

      if (Option.isSome(saved) && saved.value.handle === handle)
        return Option.some({ handle, did: saved.value.session.did });

      yield* Ref.set(active, Option.none());

      const client = yield* oauth;

      const session = yield* identityResolver.resolveHandle(handle).pipe(
        Effect.provideService(FetchHttpClient.Fetch, previewFetch),
        Effect.flatMap(({ did }) =>
          Effect.tryPromise({
            try: () => client.restore(did),
            catch: failed("No saved session for this account."),
          }),
        ),
        Effect.option,
      );

      return Option.isSome(session)
        ? yield* activate(session.value)
        : Option.none();
    });

    const begin = Effect.fn("BrowserLogin.begin")(function* (handle: string) {
      const client = yield* oauth;

      const url = yield* Effect.tryPromise({
        try: (signal) =>
          client.authorize(handle, { scope, prompt: "login", signal }),
        catch: failed(
          "Couldn’t start sign-in. Check that the selected PDS and its issuer are running.",
        ),
      });

      yield* browser.authorize(url);
    });

    const boundClient = Effect.fn("BrowserLogin.boundClient")(function* (
      session: OAuthSession,
    ) {
      const { aud } = yield* Effect.tryPromise({
        try: () => session.getTokenInfo(),
        catch: failed("Your session has expired. Sign in again."),
      });

      // Use the absolute target so a retry stays bound to the original PDS after refresh.
      const resource: {
        fetchHandler(
          url: string,
          init?: RequestInit,
        ): ReturnType<OAuthSession["fetchHandler"]>;
      } = session;

      return yield* XrpcClient.fromSession({
        origin: aud,
        send: (url, init) =>
          Effect.tryPromise({
            try: () => resource.fetchHandler(url, init),
            catch: (cause) => new AuthenticatedRequestFailed({ cause }),
          }),
      }).pipe(
        Effect.mapError(failed("Couldn’t verify the signed-in account.")),
      );
    });

    const textPost = (text: string, createdAt: string) =>
      decodePost({ $type: PostCollection, text, createdAt }).pipe(
        Effect.mapError(
          failed(
            "Post text must fit within 300 graphemes and 3000 UTF-8 bytes.",
          ),
        ),
      );

    const publish = Effect.fn("BrowserLogin.publish")(function* (
      handle: string,
      text: string,
    ) {
      const signedIn = yield* Ref.get(active);

      if (Option.isNone(signedIn) || signedIn.value.handle !== handle)
        return yield* new BrowserFailure({
          message: "Sign in to this account before publishing.",
        });

      const { session } = signedIn.value;
      const now = yield* DateTime.now;
      const record = yield* textPost(text, DateTime.formatIso(now));
      const { procedure } = yield* boundClient(session);

      return yield* finishWrite(
        procedure(createRecord, {
          input: { repo: session.did, collection: PostCollection, record },
        }),
        import.meta.env.VITE_POST_TRACE,
      );
    });

    const postTarget = Effect.fnUntraced(function* (post: TimelinePost) {
      const signedIn = yield* Ref.get(active);

      if (Option.isNone(signedIn) || signedIn.value.session.did !== post.author)
        return yield* new BrowserFailure({
          message: "Sign in as the author to change this post.",
        });

      const prefix = `at://${post.author}/${PostCollection}/`;

      if (!Text.startsWith(post.uri, prefix))
        return yield* new BrowserFailure({
          message: "This post has an invalid repository URI.",
        });

      const { procedure } = yield* boundClient(signedIn.value.session);

      return {
        procedure,
        input: {
          repo: post.author,
          collection: PostCollection,
          rkey: Text.slice(post.uri, prefix.length),
          swapRecord: post.cid,
        },
      };
    });

    const edit = Effect.fn("BrowserLogin.edit")(function* (
      post: TimelinePost,
      text: string,
    ) {
      const record = yield* textPost(text, post.createdAt);
      const { procedure, input } = yield* postTarget(post);

      yield* finishWrite(procedure(putRecord, { input: { ...input, record } }));
    });

    const remove = Effect.fn("BrowserLogin.remove")(function* (
      post: TimelinePost,
    ) {
      const { procedure, input } = yield* postTarget(post);

      yield* finishWrite(procedure(deleteRecord, { input }));
    });

    return BrowserLogin.of({ restore, select, begin, publish, edit, remove });
  });

  static readonly layer = Layer.effect(this, this.make).pipe(
    Layer.provide([BrowserXrpc, BrowserIdentity]),
  );
}
