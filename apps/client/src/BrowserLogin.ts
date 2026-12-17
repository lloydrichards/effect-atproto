import type { OAuthSession } from "@atproto/oauth-client-browser";
import { XrpcClient } from "@repo/atproto";
import { resolveHandle } from "@repo/domain/Identity";
import {
  createRecord,
  CreatePostScope,
  PostCollection,
  TextPost,
  type PostCreated,
} from "@repo/domain/Post";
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
} from "effect";
import { FetchHttpClient } from "effect/http";
import {
  previewAuthorizationUrl,
  previewCallback,
  previewFetch,
} from "./PreviewTransport";
import { accounts, browserRequest, BrowserXrpc } from "./services";

const scope = "atproto " + CreatePostScope;
const decodePost = Schema.decodeUnknownEffect(TextPost);
const createPath = `/xrpc/${createRecord.nsid}` as const;
const previewAccountKey = "atproto-preview-account";

const findAccount = (handle: string) =>
  Arr.findFirst(accounts, (account) => account.handle === handle);

class IdentityMismatch extends Data.TaggedError("LocalIdentityMismatch")<{
  readonly handle: string;
}> {}

const resolveLocalHandle = Effect.fn("BrowserLogin.resolveLocalHandle")(
  function* (handle: string) {
    const account = findAccount(handle);

    if (Predicate.isTagged(account, "None")) return null;

    const xrpc = yield* XrpcClient;
    const { origin } = account.value;

    const response = yield* xrpc
      .query(resolveHandle, {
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

    const { did } = response;

    const { isAtprotoDidWeb, didWebToUrl } = yield* Effect.promise(
      () => import("@atproto/did"),
    );

    if (!isAtprotoDidWeb(did) || didWebToUrl(did).origin !== origin)
      return yield* new IdentityMismatch({ handle });

    return did;
  },
);

/**
 * Manage the Effect UI composer's active account and send its authorized writes.
 * The official browser client owns persistence and OAuth token exchange.
 */
export class BrowserLogin extends Context.Service<
  BrowserLogin,
  {
    readonly restore: Effect.Effect<string | null, string>;
    readonly select: (handle: string) => Effect.Effect<string | null, string>;
    readonly begin: (handle: string) => Effect.Effect<void, string>;
    readonly publish: (
      handle: string,
      text: string,
    ) => Effect.Effect<PostCreated, string>;
  }
>()("@repo/client/BrowserLogin") {
  static readonly layer = Layer.effect(
    BrowserLogin,
    Effect.gen(function* () {
      const xrpc = yield* XrpcClient;
      const run = Effect.runPromiseWith(yield* Effect.context<XrpcClient>());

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
                fetch: previewFetch,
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
        const identity = yield* Effect.tryPromise({
          try: () => client.oauthResolver.resolveIdentity(session.did),
          catch: () => "Couldn’t verify the signed-in account.",
        });

        if (Predicate.isTagged(findAccount(identity.handle), "None"))
          return yield* Effect.fail(
            "The signed-in account is outside this demo.",
          );

        yield* Ref.set(active, { handle: identity.handle, session });

        if (previewCallback)
          yield* Effect.sync(() =>
            localStorage.setItem(previewAccountKey, session.did),
          );

        return identity.handle;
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

        if (saved?.handle === handle) return handle;

        yield* Ref.set(active, null);

        const session = yield* Effect.tryPromise({
          try: (signal) =>
            client.oauthResolver
              .resolveIdentity(handle, { signal })
              .then(({ did }) => client.restore(did)),
          catch: () => "No saved session for this account.",
        }).pipe(Effect.orElseSucceed(() => null));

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

        const record = yield* decodePost({
          $type: PostCollection,
          text,
          createdAt: DateTime.formatIso(now),
        }).pipe(
          Effect.mapError(
            () =>
              "Post text must fit within 300 graphemes and 3000 UTF-8 bytes.",
          ),
        );

        const { aud } = yield* Effect.tryPromise({
          try: () => session.getTokenInfo(),
          catch: () => "Your session has expired. Sign in again to publish.",
        });

        const origin = new URL(aud).origin;

        return yield* xrpc
          .procedure(createRecord, {
            origin,
            input: { repo: session.did, collection: PostCollection, record },
          })
          .pipe(
            browserRequest({}),
            Effect.provideService(FetchHttpClient.Fetch, (input, init) => {
              const url = new URL(input instanceof Request ? input.url : input);

              if (url.href !== origin + createPath)
                return Promise.reject(new IdentityMismatch({ handle }));

              return session.fetchHandler(createPath, init);
            }),
            Effect.timeout("8 seconds"),
            Effect.mapError((error) => {
              if (Predicate.isTagged(error, "XrpcRemoteError")) {
                if (error.status === 401)
                  return "Your session has expired. Sign in again to publish.";

                if (error.status === 403)
                  return "This account hasn’t granted permission to publish.";
              }

              return "The write could not be confirmed. Check the timeline before trying again.";
            }),
          );
      });

      return BrowserLogin.of({ restore, select, begin, publish });
    }),
  ).pipe(Layer.provide(BrowserXrpc));
}
