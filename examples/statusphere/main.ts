import {
  BrowserOAuthClient,
  buildAtprotoLoopbackClientMetadata,
  OAuthCallbackError,
  type OAuthSession,
} from "@atproto/oauth-client-browser";
import { Syntax, XrpcClient } from "@effect-atproto/core";
import {
  Array as Arr,
  DateTime,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
  String as Text,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { Command, Component, UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { CurrentAccount, oauth, scope, Status, syncStatuses } from "./Status";

const port = new URL(import.meta.url).port;
const presets = ["😊", "🥹", "😴", "🫠", "🤩", "😎", "❤️‍🔥", "👩🏽‍💻"];
const Records = Schema.Array(Status.record.schema);
const isCallbackError = Schema.is(Schema.instanceOf(OAuthCallbackError));
const interrupted = "Sign-in wasn’t completed.";

const Message = UiSchema.TaggedEnum({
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

const Action = UiSchema.TaggedEnum({
  Restore: {},
  SignIn: { identifier: Syntax.AtIdentifier },
  Publish: { did: Syntax.Did, status: Schema.String },
  SignOut: { did: Syntax.Did },
});

class Account extends Command.Service<Account>()("statusphere/Account", {
  args: { action: Action },
  success: Message,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* Effect.acquireRelease(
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
            Effect.catch(() =>
              Effect.logWarning("OAuth client disposal failed"),
            ),
          ),
      );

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
              Message.Loaded({ did: session.did, ...result }),
            onFailure: () =>
              Message.Failed({
                did: session.did,
                notice:
                  status === undefined
                    ? "Couldn’t load your history from the PDS. Reload to try again."
                    : "Couldn’t confirm your status. Reload before posting again.",
              }),
          }),
        );

      const restore = Effect.fnUntraced(function* (denied: boolean) {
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
            restore(false).pipe(
              Effect.catchIf(
                ({ cause }) =>
                  isCallbackError(cause) &&
                  cause.params.get("error") === "access_denied",
                () => restore(true),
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
          Effect.orElseSucceed(() =>
            Predicate.isTagged(action, "SignIn") &&
            Schema.is(Syntax.Did)(action.identifier)
              ? Message.SignInInterrupted()
              : Message.SignedOut({
                  notice: Predicate.isTagged(action, "SignOut")
                    ? "Couldn’t confirm revocation. Check your account settings."
                    : "Couldn’t sign in. Check your handle and try again.",
                }),
          ),
        );
    }),
  );
}

const timestamp = (createdAt: string) =>
  Option.match(DateTime.make(createdAt), {
    onNone: () => createdAt,
    onSome: (date) =>
      DateTime.formatLocal(date, { dateStyle: "medium", timeStyle: "short" }),
  });

const signInForm = (
  h: Html.H<typeof Message.Type>,
  handle: string,
  busy: boolean,
) =>
  h.form.on("submit", Message.RequestedSignIn()).children(
    h.h2("How’s your day?"),
    h.p("Sign in to post a single emoji to your AT Protocol account."),
    h.label.attr("for", "handle").children("Your handle"),
    h.input
      .class("ds-input mt-1.5 mb-4 placeholder:text-muted-foreground")
      .attrs({
        id: "handle",
        placeholder: "alice.bsky.social",
        required: "",
        autocapitalize: "none",
        spellcheck: "false",
      })
      .value(handle)
      .disabled(busy)
      .on("input", ({ value }) => Message.EditedHandle({ handle: value })),
    h.button
      .class(
        "ds-button ds-button-primary w-full text-sm font-heading px-4 py-2",
      )
      .attr("type", "submit")
      .disabled(busy)
      .children("Sign in →"),
  );

const picker = (h: Html.H<typeof Message.Type>, disabled: boolean) =>
  h.fieldset
    .class(
      "ds-panel mt-3 grid grid-cols-2 gap-(--edge-width) bg-border @min-[14rem]:grid-cols-4 @sm:grid-cols-8",
    )
    .attr("aria-labelledby", "prompt")
    .children(
      Arr.map(presets, (status) =>
        h.button
          .key(status)
          .class(
            "ds-button min-h-12 border-0 p-0 text-2xl shadow-none enabled:active:bg-marker focus-visible:-outline-offset-4",
          )
          .disabled(disabled)
          .on("click", Message.PickedStatus({ status }))
          .children(status),
      ),
    );

const App = Html.component({
  name: "Statusphere",
  model: Schema.Struct({
    handle: Schema.String,
    did: Schema.NullOr(Syntax.Did),
    records: Schema.NullOr(Records),
    canPost: Schema.Boolean,
    notice: Schema.String,
  }),
  message: Message,
})
  .make({
    init: ($) =>
      $.set({
        handle: "",
        did: null,
        records: [],
        canPost: false,
        notice: "Checking your session…",
      }).run(Account.make({ action: Action.Restore() })),
    update: {
      EditedHandle: ($, { handle }) => $.evolve({ handle }),
      RequestedSignIn: ($) => {
        const handle = Text.toLowerCase(Text.trim($.model.handle));

        const identifier =
          $.model.did ?? (Schema.is(Syntax.Handle)(handle) ? handle : null);

        return identifier
          ? $.evolve({ notice: "Opening your sign-in page…" }).run(
              Account.make({ action: Action.SignIn({ identifier }) }),
            )
          : $.evolve({
              notice: "Enter a handle like alice.bsky.social without the @.",
            });
      },
      PickedStatus: ($, { status }) =>
        $.model.did && $.model.canPost
          ? $.evolve({ notice: "Posting…" }).run(
              Account.make({
                action: Action.Publish({ did: $.model.did, status }),
              }),
            )
          : $.model,
      ClickedSignOut: ($) =>
        $.model.did
          ? $.evolve({ notice: "Signing out…" }).run(
              Account.make({ action: Action.SignOut({ did: $.model.did }) }),
            )
          : $.model,
      SignInInterrupted: ($) => $.evolve({ notice: interrupted }),
      Loaded: ($, { did, records, canPost, notice = "" }) =>
        $.evolve({ did, records, canPost, notice }),
      SignedOut: ($, { notice }) =>
        $.evolve({ did: null, records: [], canPost: false, notice }),
      Failed: ($, { did, notice }) =>
        $.evolve({ did, records: null, canPost: false, notice }),
    },
    view: (h, model) => {
      const busy = h.isRunning(Account);
      const [latest, ...older] = model.records ?? [];
      const needsConsent = model.records !== null && !model.canPost;

      return h.div(
        model.did
          ? h.section
              .class("@container")
              .children(
                h.div
                  .class("flex flex-wrap items-center justify-between gap-2")
                  .children(
                    h.h2("Latest status"),
                    h.button
                      .class(
                        "ds-button ds-button-neutral text-sm font-heading px-4 py-2",
                      )
                      .attr("id", "logout")
                      .disabled(busy)
                      .on("click", Message.ClickedSignOut())
                      .children("Sign out"),
                  ),
                h.small.class("mt-2 block wrap-anywhere").children(model.did),
                h.output
                  .class(latest ? "text-6xl" : "text-sm text-muted-foreground")
                  .children(
                    model.records
                      ? (latest?.status ?? "No status yet")
                      : "Status unavailable",
                  ),
                h.h3
                  .attr("id", "prompt")
                  .children(
                    needsConsent
                      ? "You have read-only access."
                      : "Pick an emoji to post publicly",
                  ),
                needsConsent &&
                  h.button
                    .class(
                      "ds-button ds-button-primary mt-3 text-sm font-heading px-4 py-2",
                    )
                    .disabled(busy)
                    .on("click", Message.RequestedSignIn())
                    .children("Allow posting"),
                picker(h, busy || !model.canPost),
                older.length > 0 && h.h3("Recent history"),
                h.ol(
                  Arr.map(older, ({ status, createdAt }) =>
                    h.li(
                      status,
                      h.time
                        .attr("datetime", createdAt)
                        .children(timestamp(createdAt)),
                    ),
                  ),
                ),
              )
          : signInForm(h, model.handle, busy),
        h.aside.attr("role", "status").children(model.notice),
      );
    },
  })
  .pipe(
    Component.provide(Account.layer.pipe(Layer.provide(FetchHttpClient.layer))),
  );

export const launch = (root: Element) =>
  Layer.launch(BrowserHost.mount(App, {}, root));
