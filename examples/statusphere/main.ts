import { layer as browser } from "./Browser";
import { Syntax } from "effect-atproto";
import {
  Array as Arr,
  DateTime,
  Layer,
  Option,
  Schema,
  String as Text,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { Component } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { Account, Action, Message, Records, interrupted } from "./Account";

const presets = ["😊", "🥹", "😴", "🫠", "🤩", "😎", "❤️‍🔥", "👩🏽‍💻"];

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

export const App = Html.component({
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
                model.records !== null &&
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
                model.records !== null && picker(h, busy || !model.canPost),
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

export const launch = (root: Element) => {
  const host = root.ownerDocument.defaultView;

  if (!host) return Layer.launch(Layer.empty);
  const { location } = host;

  if (location.hostname === "localhost") {
    const target = new URL(location.href);
    target.hostname = "127.0.0.1";
    location.replace(target);
  }

  return Layer.launch(
    BrowserHost.mount(App, {}, root).pipe(Layer.provide(browser(host))),
  );
};
