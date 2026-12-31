import { Syntax, XrpcClient } from "effect-atproto";
import { Sessions, RestoreError, type SessionId } from "effect-atproto/oauth";
import { Effect, Option, Predicate, Schema, String as Text } from "effect";
import { Command, UiSchema } from "effect/ui";
import { CurrentAccount, scope, Status, syncStatuses } from "./Status";
import { Browser } from "./Browser";

export const Records = Schema.Array(Status.record.schema);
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

export class Account extends Command.Service<Account>()("statusphere/Account", {
  args: { action: Action },
  success: Message,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sessions = yield* Sessions;
      const browser = yield* Browser;
      const reader = yield* XrpcClient.Client.make;

      const load = Effect.fnUntraced(function* (
        id: SessionId,
        post?: { did: Syntax.Did; status: string },
      ) {
        const session = yield* sessions.restore(id);

        if (post && session.did !== post.did)
          return yield* new RestoreError({ reason: "closed" });

        const status = post?.status;

        return yield* syncStatuses(status).pipe(
          Effect.provideService(CurrentAccount, session),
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
      });

      const restore = Effect.fnUntraced(function* (denied: boolean) {
        const id = yield* browser.selected;

        if (Option.isNone(id))
          return Message.SignedOut({ notice: denied ? interrupted : "" });
        const message = yield* load(id.value);

        return denied && Predicate.isTagged(message, "Loaded")
          ? Message.Loaded({ ...message, notice: interrupted })
          : message;
      });

      return ({ action }) =>
        Action.match(action, {
          Restore: () =>
            Option.match(browser.callback, {
              onNone: () => restore(false),
              onSome: (params) =>
                sessions
                  .completeLogin(params, { binding: browser.binding })
                  .pipe(
                    Effect.flatMap(({ sessionId }) => load(sessionId)),
                    Effect.catchTag(
                      "OAuthLoginError",
                      Effect.fnUntraced(function* (error) {
                        if (error.reason === "denied")
                          return yield* restore(true);

                        return yield* error;
                      }),
                    ),
                  ),
            }),
          SignIn: ({ identifier }) =>
            sessions
              .beginLogin({
                account: identifier,
                scopes: Text.split(scope, " "),
                binding: browser.binding,
                continuation: "status",
              })
              .pipe(
                Effect.flatMap(browser.navigate),
                Effect.as(Message.SignInInterrupted()),
              ),
          Publish: (post) =>
            browser.selected.pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () =>
                    Effect.fail(new RestoreError({ reason: "closed" })),
                  onSome: (id) => load(id, post),
                }),
              ),
            ),
          SignOut: () =>
            browser.selected.pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.succeed("already-closed" as const),
                  onSome: sessions.signOut,
                }),
              ),
              Effect.map((outcome) =>
                Message.SignedOut({
                  notice:
                    outcome === "unconfirmed"
                      ? "Signed out locally. Revocation could not be confirmed."
                      : "",
                }),
              ),
            ),
        }).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("Account action failed", action._tag, error._tag),
          ),
          Effect.orElseSucceed(() => {
            if (Predicate.isTagged(action, "SignOut"))
              return Message.Failed({
                did: action.did,
                notice: "Couldn’t sign out. Try again.",
              });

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
                  notice: Predicate.isTagged(action, "Restore")
                    ? "Couldn’t restore your account. Reload or sign in again."
                    : "Couldn’t sign in. Check your handle and try again.",
                });
          }),
        );
    }),
  );
}
