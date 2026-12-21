import type { OAuthSession } from "@atproto/oauth-client-browser";
import {
  Identity,
  Syntax,
  XrpcClient,
  XrpcSession,
  type XrpcError,
} from "effect-atproto";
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
  Predicate,
  Ref,
  Schema,
  String as Text,
  Tracer,
} from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import {
  previewAuthorizationUrl,
  previewCallback,
  previewFetch,
} from "./PreviewTransport";
import { accounts, browserRequest, BrowserXrpc } from "./services";

const scope = "atproto " + PostWriteScope;
const decodePost = Schema.decodeUnknownEffect(TextPost);
const previewAccountKey = "atproto-preview-account";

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

const tracedResourceFetch = Effect.gen(function* () {
  const run = Effect.runPromiseWith(yield* Effect.context());

  const send: typeof fetch = (input, init) => {
    if (!(input instanceof Request) || init !== undefined)
      return previewFetch(input, init);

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

    return run(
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
        (span) =>
          Effect.tryPromise({
            try: () => {
              const headers = new Headers(input.headers);

              headers.set(
                "traceparent",
                `00-${span.traceId}-${span.spanId}-01`,
              );
              headers.set(
                "b3",
                `${span.traceId}-${span.spanId}-1-${parent.spanId}`,
              );

              return previewFetch(input, { headers });
            },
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
          ),
      ),
    );
  };

  return send;
});

const resolveLocalHandle = Effect.fn("BrowserLogin.resolveLocalHandle")(
  function* (handle: string) {
    const account = findAccount(handle);

    if (
      Predicate.isTagged(account, "None") ||
      !Schema.is(Syntax.Handle)(handle)
    )
      return null;

    const xrpc = yield* XrpcClient;
    const { origin } = account.value;

    const response = yield* xrpc
      .query(Identity.resolveHandle, {
        origin,
        params: { handle },
      })
      .pipe(
        browserRequest({}),
        Effect.provideService(FetchHttpClient.Fetch, previewFetch),
        Effect.catchTag("XrpcRemoteError", (error) =>
          error.reason.code === "HandleNotFound"
            ? Effect.succeed(null)
            : Effect.fail(error),
        ),
      );

    if (!response) return null;

    const parsed = Identity.parseWebDid(response.did, development);

    if (parsed?.url.origin !== origin)
      return yield* new IdentityMismatch({ handle });

    return parsed.did;
  },
);

const BrowserIdentity = Layer.unwrap(
  Effect.map(XrpcClient, (xrpc) =>
    Identity.Resolver.layer({
      ...development,
      lookupHandle: (handle) =>
        resolveLocalHandle(handle).pipe(
          Effect.provideService(XrpcClient, xrpc),
          Effect.map((did) => did ?? undefined),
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
  request: Effect.Effect<A, XrpcError>,
  propagate = false,
) =>
  request.pipe(
    Effect.provideService(HttpClient.TracerPropagationEnabled, propagate),
    Effect.timeout("8 seconds"),
    Effect.mapError((error) => {
      if (Predicate.isTagged(error, "XrpcRemoteError")) {
        if (error.status === 401 || error.status === 403)
          return "Sign in again to grant this account permission to write posts.";

        if (error.reason.code === "InvalidSwap")
          return "This post has changed. Cancel and reopen it to use the latest version.";
      }

      return "The write could not be confirmed. Check the timeline before trying again.";
    }),
  );

const noSession = Effect.succeed(null);

const denyWrite = Effect.fn("BrowserLogin.denyWrite")(() =>
  Effect.fail("This viewer is read-only."),
);

/**
 * Manage the Effect UI composer's active account and send its authorized writes.
 * The official browser client owns persistence and OAuth token exchange.
 */
export class BrowserLogin extends Context.Service<
  BrowserLogin,
  {
    readonly restore: Effect.Effect<SessionAccount | null, string>;
    readonly select: (
      handle: string,
    ) => Effect.Effect<SessionAccount | null, string>;
    readonly begin: (handle: string) => Effect.Effect<void, string>;
    readonly publish: (
      handle: string,
      text: string,
    ) => Effect.Effect<PostCreated, string>;
    readonly edit: (
      post: TimelinePost,
      text: string,
    ) => Effect.Effect<void, string>;
    readonly remove: (post: TimelinePost) => Effect.Effect<void, string>;
  }
>()("@repo/client/BrowserLogin") {
  /** Avoid initializing the loopback OAuth client on the hosted viewer. */
  static readonly readOnly = Layer.succeed(
    BrowserLogin,
    BrowserLogin.of({
      restore: noSession,
      select: Effect.fn("BrowserLogin.select")(() => noSession),
      begin: denyWrite,
      publish: denyWrite,
      edit: denyWrite,
      remove: denyWrite,
    }),
  );

  static readonly layer = Layer.effect(
    BrowserLogin,
    Effect.gen(function* () {
      const identityResolver = yield* Identity.Resolver;
      const run = Effect.runPromiseWith(yield* Effect.context<XrpcClient>());

      const fetch = import.meta.env.VITE_POST_TRACE
        ? yield* tracedResourceFetch
        : previewFetch;

      const active = yield* Ref.make<{
        readonly handle: string;
        readonly session: OAuthSession;
      } | null>(null);

      const client = yield* Effect.acquireRelease(
        Effect.promise(() => import("@atproto/oauth-client-browser")).pipe(
          Effect.map(
            ({ BrowserOAuthClient, buildAtprotoLoopbackClientMetadata }) =>
              new BrowserOAuthClient({
                allowHttp: true,
                clientMetadata: buildAtprotoLoopbackClientMetadata({
                  redirect_uris: [
                    new URL(previewCallback ?? window.location.origin).href,
                  ],
                  scope,
                }),
                fetch,
                handleResolver: {
                  resolve: (handle, options) =>
                    run(
                      resolveLocalHandle(handle),
                      options?.signal ? { signal: options.signal } : undefined,
                    ),
                },
              }),
          ),
        ),
        (oauth) => Effect.promise(() => oauth.dispose()),
      );

      const activate = Effect.fn("BrowserLogin.activate")(function* (
        session: OAuthSession,
      ) {
        const webDid = Identity.parseWebDid(session.did, development);

        if (!Arr.some(accounts, ({ origin }) => webDid?.url.origin === origin))
          return yield* Effect.fail(
            "The signed-in account is outside this demo.",
          );

        const identity = yield* identityResolver.resolveDid(session.did).pipe(
          Effect.provideService(FetchHttpClient.Fetch, previewFetch),
          Effect.mapError(() => "Couldn’t verify the signed-in account."),
        );

        yield* Ref.set(active, { handle: identity.handle, session });

        if (previewCallback)
          yield* Effect.sync(() =>
            localStorage.setItem(previewAccountKey, session.did),
          );

        return { handle: identity.handle, did: session.did };
      });

      const restore = Effect.gen(function* () {
        const result = yield* Effect.tryPromise({
          try: () => {
            if (!previewCallback) return client.init();

            const params = client.readCallbackParams();

            if (params)
              return client.initCallback(
                params,
                client.clientMetadata.redirect_uris[0],
              );

            const did = localStorage.getItem(previewAccountKey);

            return did
              ? client.restore(did).then((session) => ({ session }))
              : Promise.resolve(undefined);
          },
          catch: () =>
            "Couldn’t finish sign-in. Choose an account to try again.",
        });

        return result ? yield* activate(result.session) : null;
      });

      const select = Effect.fn("BrowserLogin.select")(function* (
        handle: string,
      ) {
        const saved = yield* Ref.get(active);

        if (saved?.handle === handle) return { handle, did: saved.session.did };

        yield* Ref.set(active, null);

        const session = yield* identityResolver.resolveHandle(handle).pipe(
          Effect.provideService(FetchHttpClient.Fetch, previewFetch),
          Effect.flatMap(({ did }) =>
            Effect.tryPromise({
              try: () => client.restore(did),
              catch: () => "No saved session for this account.",
            }),
          ),
          Effect.orElseSucceed(() => null),
        );

        return session ? yield* activate(session) : null;
      });

      const begin = Effect.fn("BrowserLogin.begin")(function* (handle: string) {
        const url = yield* Effect.tryPromise({
          try: (signal) =>
            client.authorize(handle, { scope, prompt: "login", signal }),
          catch: () =>
            "Couldn’t start sign-in. Check that the selected PDS and its issuer are running.",
        });

        yield* Effect.sync(() =>
          window.location.assign(previewAuthorizationUrl(url)),
        );
      });

      const boundClient = Effect.fn("BrowserLogin.boundClient")(function* (
        session: OAuthSession,
      ) {
        const { aud } = yield* Effect.tryPromise({
          try: () => session.getTokenInfo(),
          catch: () => "Your session has expired. Sign in again.",
        });

        // Use the absolute target so a retry stays bound to the original PDS after refresh.
        const resource: {
          fetchHandler(url: string, init?: RequestInit): Promise<Response>;
        } = session;

        return yield* XrpcSession.client({
          origin: aud,
          send: (url, init) =>
            Effect.tryPromise({
              try: () => resource.fetchHandler(url, init),
              catch: (cause) => new AuthenticatedRequestFailed({ cause }),
            }),
        }).pipe(
          Effect.mapError(() => "Couldn’t verify the signed-in account."),
        );
      });

      const textPost = (text: string, createdAt: string) =>
        decodePost({ $type: PostCollection, text, createdAt }).pipe(
          Effect.mapError(
            () =>
              "Post text must fit within 300 graphemes and 3000 UTF-8 bytes.",
          ),
        );

      const publish = Effect.fn("BrowserLogin.publish")(function* (
        handle: string,
        text: string,
      ) {
        const signedIn = yield* Ref.get(active);

        if (signedIn?.handle !== handle)
          return yield* Effect.fail(
            "Sign in to this account before publishing.",
          );

        const { session } = signedIn;
        const now = yield* DateTime.now;
        const record = yield* textPost(text, DateTime.formatIso(now));
        const account = yield* boundClient(session);

        return yield* finishWrite(
          account.procedure(createRecord, {
            input: { repo: session.did, collection: PostCollection, record },
          }),
          import.meta.env.VITE_POST_TRACE,
        );
      });

      const postTarget = Effect.fnUntraced(function* (post: TimelinePost) {
        const signedIn = yield* Ref.get(active);

        if (signedIn?.session.did !== post.author)
          return yield* Effect.fail(
            "Sign in as the author to change this post.",
          );

        const prefix = `at://${post.author}/${PostCollection}/`;

        if (!Text.startsWith(post.uri, prefix))
          return yield* Effect.fail("This post has an invalid repository URI.");

        const client = yield* boundClient(signedIn.session);

        return {
          client,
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
        const { client, input } = yield* postTarget(post);

        yield* finishWrite(
          client.procedure(putRecord, { input: { ...input, record } }),
        );
      });

      const remove = Effect.fn("BrowserLogin.remove")(function* (
        post: TimelinePost,
      ) {
        const { client, input } = yield* postTarget(post);

        yield* finishWrite(client.procedure(deleteRecord, { input }));
      });

      return BrowserLogin.of({ restore, select, begin, publish, edit, remove });
    }),
  ).pipe(Layer.provide([BrowserXrpc, BrowserIdentity]));
}
