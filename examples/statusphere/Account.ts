import {
  BrowserOAuthClient,
  buildAtprotoLoopbackClientMetadata,
  OAuthCallbackError,
  type OAuthSession,
} from "@atproto/oauth-client-browser";
import { Syntax, XrpcClient } from "@effect-atproto/core";
import { Context, Data, Effect, Layer, Predicate, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { CurrentAccount, scope, Status, syncStatuses } from "./Status";

class OAuthError extends Data.TaggedError("OAuthError")<{
  readonly cause: unknown;
}> {}

const oauth = <A>(request: (signal: AbortSignal) => PromiseLike<A>) =>
  Effect.callback<A, OAuthError>((resume, signal) => {
    void request(signal).then(
      (value) => resume(Effect.succeed(value)),
      (cause: unknown) => resume(Effect.fail(new OAuthError({ cause }))),
    );
  }).pipe(
    Effect.catchDefect((cause) => Effect.fail(new OAuthError({ cause }))),
  );

const port = new URL(import.meta.url).port;
export const Records = Schema.Array(Status.record.schema);
const isCallbackError = Schema.is(Schema.instanceOf(OAuthCallbackError));
export const interrupted = "Sign-in wasn’t completed.";

export const Message = UiSchema.TaggedEnum({
  EditedHandle: { handle: Schema.String },
  RequestedSignIn: {},
  PickedStatus: { status: Schema.String },
  ClickedSignOut: {},
  SignedOut: { notice: Schema.String },
  SignInInterrupted: {},
  Loaded: {
    did: Syntax.Did,
    records: Records,
    canPost: Schema.Boolean,
    notice: Schema.optionalKey(Schema.String),
  },
  Failed: { did: Syntax.Did, notice: Schema.String },
});

export const Action = UiSchema.TaggedEnum({
  Restore: {},
  SignIn: { identifier: Syntax.AtIdentifier },
  Publish: { did: Syntax.Did, status: Schema.String },
  SignOut: { did: Syntax.Did },
});

export class BrowserOAuth extends Context.Service<
  BrowserOAuth,
  Pick<
    BrowserOAuthClient,
    "init" | "initRestore" | "restore" | "signInRedirect" | "revoke"
  >
>()("statusphere/BrowserOAuth") {
  static readonly make = Effect.acquireRelease(
    Effect.sync(
      () =>
        new BrowserOAuthClient({
          handleResolver: "https://public.api.bsky.app",
          clientMetadata: buildAtprotoLoopbackClientMetadata({
            redirect_uris: [`http://127.0.0.1:${port}/`],
            scope,
          }),
        }),
    ),
    (browser) =>
      oauth(() => browser.dispose()).pipe(
        Effect.catch(() => Effect.logWarning("OAuth client disposal failed")),
      ),
  );

  static readonly layer = Layer.effect(this, this.make);
}

export class Account extends Command.Service<Account>()("statusphere/Account", {
  args: { action: Action },
  success: Message,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* BrowserOAuth;
      const reader = yield* XrpcClient.Client.make;

      const load = (session: OAuthSession, status?: string) =>
        syncStatuses(status).pipe(
          Effect.provideServiceEffect(
            CurrentAccount,
            XrpcClient.fromOAuthSession(session),
          ),
          Effect.provideService(XrpcClient.Client, reader),
          Effect.tapError((error) =>
            Effect.logWarning("Status sync failed", error._tag),
          ),
          Effect.match({
            onSuccess: (result) =>
              Message.Loaded({
                did: session.did,
                ...result,
                notice:
                  status !== undefined && !result.canPost
                    ? "Posting permission changed. Nothing was posted. Choose Allow posting to try again."
                    : "",
              }),
            onFailure: (error) => {
              if (Predicate.isTagged(error, "HistoryUnavailable"))
                return Message.Failed({
                  did: session.did,
                  notice: error.posted
                    ? "Posted. Reload to refresh your history."
                    : "Couldn’t load your history from the PDS. Reload to try again.",
                });

              return Message.Failed({
                did: session.did,
                notice:
                  status === undefined
                    ? "Couldn’t restore your account. Sign out and try again."
                    : "Couldn’t confirm your status. Reload before posting again.",
              });
            },
          }),
        );

      const restore = Effect.fnUntraced(function* (
        mode: "initial" | "access-denied",
      ) {
        const denied = mode === "access-denied";

        const result = yield* oauth(() =>
          denied ? client.initRestore() : client.init(),
        );

        if (!result)
          return Message.SignedOut({ notice: denied ? interrupted : "" });

        const message = yield* load(result.session);

        return denied && Predicate.isTagged(message, "Loaded")
          ? Message.Loaded({ ...message, notice: interrupted })
          : message;
      });

      return ({ action }) =>
        Action.match(action, {
          Restore: () =>
            restore("initial").pipe(
              Effect.catchIf(
                ({ cause }) =>
                  isCallbackError(cause) &&
                  cause.params.get("error") === "access_denied",
                () => restore("access-denied"),
              ),
            ),
          SignIn: ({ identifier }) =>
            oauth((signal) =>
              client.signInRedirect(identifier, {
                signal,
                prompt: Schema.is(Syntax.Did)(identifier)
                  ? "consent"
                  : undefined,
              }),
            ),
          Publish: ({ did, status }) =>
            oauth(() => client.restore(did)).pipe(
              Effect.flatMap((session) => load(session, status)),
            ),
          SignOut: ({ did }) =>
            oauth(() => client.revoke(did)).pipe(
              Effect.as(Message.SignedOut({ notice: "" })),
            ),
        }).pipe(
          Effect.tapError(({ cause }) =>
            Effect.logWarning(
              "Account action failed",
              action._tag,
              Predicate.isError(cause) ? cause.name : "OAuthError",
            ),
          ),
          Effect.orElseSucceed(() => {
            if (Predicate.isTagged(action, "Publish"))
              return Message.Failed({
                did: action.did,
                notice:
                  "Couldn’t restore your account. Nothing was posted. Reload or sign out and try again.",
              });

            return Predicate.isTagged(action, "SignIn") &&
              Schema.is(Syntax.Did)(action.identifier)
              ? Message.SignInInterrupted()
              : Message.SignedOut({
                  notice: Predicate.isTagged(action, "SignOut")
                    ? "Couldn’t confirm revocation. Check your account settings."
                    : "Couldn’t sign in. Check your handle and try again.",
                });
          }),
        );
    }),
  );
}
