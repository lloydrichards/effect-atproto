import { PostTraceId, PostTraceSpan } from "@repo/domain/PostTrace";
import { Array as Arr, Effect, Option, Schema, String as Text } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { BrowserLogin, SessionAccount } from "./BrowserLogin";
import {
  FailedPostTrace,
  PublishedTrace,
  RecentPostTrace,
} from "./PublishedTrace";
import { portrait } from "./PostFlow";
import { accounts } from "./services";

const Message = UiSchema.TaggedEnum({
  SwitchedAccount: { handle: Schema.String },
  ClickedSignIn: {},
  SelectedSession: { account: Schema.NullOr(SessionAccount) },
  EditedPost: { text: Schema.String },
  SubmittedPost: {},
  InspectTrace: { traceId: PostTraceId },
  AcceptedPost: {
    uri: Schema.String,
    trace: Schema.optionalKey(PublishedTrace),
  },
  Failed: {
    reason: Schema.String,
    trace: Schema.optionalKey(FailedPostTrace),
  },
});

const Action = UiSchema.TaggedEnum({
  Restore: {},
  Select: { handle: Schema.String },
  SignIn: { handle: Schema.String },
  Publish: { handle: Schema.String, text: Schema.String },
});

const selectedSession = (account: Option.Option<SessionAccount>) =>
  Message.SelectedSession({ account: Option.getOrNull(account) });

class Compose extends Command.Service<Compose>()("client/Compose", {
  args: { action: Action },
  success: Message,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      BrowserLogin,
      (login) =>
        ({ action }) =>
          Action.match(action, {
            Restore: () => login.restore.pipe(Effect.map(selectedSession)),
            Select: ({ handle }) =>
              login.select(handle).pipe(Effect.map(selectedSession)),
            SignIn: ({ handle }) =>
              login
                .begin(handle)
                .pipe(Effect.as(Message.SelectedSession({ account: null }))),
            Publish: ({ handle, text }) => {
              const publish = login.publish(handle, text);

              return import.meta.env.VITE_POST_TRACE
                ? Effect.useSpan(
                    PostTraceSpan.browser,
                    { root: true },
                    (span) => {
                      const trace = {
                        traceId: span.traceId,
                        spanId: span.spanId,
                        startedAt: Number(span.status.startTime) / 1_000_000,
                      };

                      return publish.pipe(
                        Effect.withParentSpan(span),
                        Effect.map(({ uri, cid }) =>
                          Message.AcceptedPost({
                            uri,
                            trace: { ...trace, status: "accepted", uri, cid },
                          }),
                        ),
                        Effect.mapError((reason) =>
                          Message.Failed({
                            reason: reason.message,
                            trace: { ...trace, status: "failed" },
                          }),
                        ),
                      );
                    },
                  ).pipe(Effect.catch(Effect.succeed))
                : publish.pipe(
                    Effect.map(({ uri }) => Message.AcceptedPost({ uri })),
                  );
            },
          }).pipe(
            Effect.catch((reason) =>
              Effect.succeed(Message.Failed({ reason: reason.message })),
            ),
          ),
    ),
  );
}

const Events = UiSchema.TaggedEnum({
  ChangedAccount: { did: Schema.NullOr(Schema.String) },
  TracedPost: { trace: RecentPostTrace },
  InspectTrace: { traceId: PostTraceId },
});

const Notice = UiSchema.TaggedEnum({
  Accepted: { uri: Schema.String, traceId: Schema.optionalKey(PostTraceId) },
  Failed: { reason: Schema.String, traceId: Schema.optionalKey(PostTraceId) },
});

const ComposerComponent = Html.component({
  name: "Composer",
  model: Schema.Struct({
    handle: Schema.String,
    signedIn: Schema.Boolean,
    draft: Schema.String,
    pending: Schema.Boolean,
    notice: Schema.NullOr(Notice),
  }),
  message: Message,
  events: Events,
}).make({
  init: ($) =>
    $.set({
      handle: accounts[0].handle,
      signedIn: false,
      draft: "",
      pending: true,
      notice: null,
    }).run(Compose.make({ action: Action.Restore() })),
  update: {
    SwitchedAccount: ($, { handle }) =>
      $.model.pending || $.model.handle === handle
        ? $.model
        : $.evolve({
            handle,
            notice: null,
            signedIn: false,
            pending: true,
          })
            .emit(Events.ChangedAccount({ did: null }))
            .run(Compose.make({ action: Action.Select({ handle }) })),
    ClickedSignIn: ($) =>
      $.model.pending
        ? $.model
        : $.evolve({ pending: true, notice: null }).run(
            Compose.make({ action: Action.SignIn({ handle: $.model.handle }) }),
          ),
    SelectedSession: ($, { account }) =>
      $.evolve({
        handle: account?.handle ?? $.model.handle,
        signedIn: account !== null,
        pending: false,
      }).emit(Events.ChangedAccount({ did: account?.did ?? null })),
    EditedPost: ($, { text }) => $.evolve({ draft: text }),
    SubmittedPost: ($) => {
      if ($.model.pending || !$.model.signedIn) return $.model;
      const text = Text.trim($.model.draft);

      if (text === "")
        return $.evolve({
          notice: Notice.Failed({ reason: "Enter some text to publish." }),
        });

      return $.evolve({ pending: true, notice: null }).run(
        Compose.make({
          action: Action.Publish({ handle: $.model.handle, text }),
        }),
      );
    },
    AcceptedPost: ($, { uri, trace }) => {
      const accepted = $.evolve({
        draft: "",
        pending: false,
        notice: Notice.Accepted(
          trace === undefined ? { uri } : { uri, traceId: trace.traceId },
        ),
      });

      return trace === undefined
        ? accepted
        : accepted.emit(
            Events.TracedPost({ trace: { ...trace, handle: $.model.handle } }),
          );
    },
    InspectTrace: ($, { traceId }) =>
      $.set($.model).emit(Events.InspectTrace({ traceId })),
    Failed: ($, { reason, trace }) => {
      const failed = $.evolve({
        pending: false,
        notice: Notice.Failed(
          trace === undefined ? { reason } : { reason, traceId: trace.traceId },
        ),
      });

      return trace === undefined
        ? failed
        : failed.emit(
            Events.TracedPost({ trace: { ...trace, handle: $.model.handle } }),
          );
    },
  },
  view: (h, model) =>
    h.div.class("composer").children(
      h.div
        .class("account-picker")
        .attr("role", "group")
        .attr("aria-label", "Publish as")
        .children(
          Arr.map(accounts, ({ handle }, index) =>
            h.button
              .key(handle)
              .class(
                handle === model.handle
                  ? "ds-button"
                  : "ds-button ds-button-neutral",
              )
              .attrs({
                type: "button",
                "aria-pressed": handle === model.handle ? "true" : "false",
              })
              .disabled(model.pending)
              .on("click", Message.SwitchedAccount({ handle }))
              .children(
                portrait(h, index === 0 ? "Alice" : "Bob"),
                h.span(handle),
              ),
          ),
        ),
      h.div.class("sign-in").children(
        model.signedIn &&
          h.p.attr("role", "status").children("Signed in as " + model.handle),
        h.button
          .class(
            model.signedIn
              ? "ds-button ds-button-neutral"
              : "ds-button ds-button-primary",
          )
          .attr("type", "button")
          .disabled(model.pending)
          .on("click", Message.ClickedSignIn())
          .children(
            model.signedIn ? "Sign in again" : "Sign in as " + model.handle,
          ),
      ),
      model.signedIn &&
        h.form
          .attrs({ method: "post" })
          .on("submit", Message.SubmittedPost())
          .children(
            h.label.attr("for", "draft").children("Post text"),
            h.textarea
              .class("ds-input")
              .attrs({ id: "draft", rows: "4", required: "" })
              .value(model.draft)
              .disabled(model.pending)
              .on("input", ({ value }) => Message.EditedPost({ text: value })),
            h.button
              .class("ds-button ds-button-primary")
              .attr("type", "submit")
              .disabled(model.pending)
              .children(model.pending ? "Publishing…" : "Publish post"),
          ),
      model.notice !== null &&
        Notice.match(model.notice, {
          Accepted: ({ uri, traceId }) =>
            h.div
              .class("notice")
              .children(
                h.p
                  .attr("role", "status")
                  .children("Accepted by the PDS for " + model.handle + "."),
                traceId !== undefined &&
                  h.button
                    .class("ds-button ds-button-neutral")
                    .attr("type", "button")
                    .on("click", Message.InspectTrace({ traceId }))
                    .children("View trace"),
                h.details.children(h.summary("Record URI"), h.code(uri)),
              ),
          Failed: ({ reason, traceId }) =>
            h.div.children(
              h.p.class("error").attr("role", "alert").children(reason),
              traceId !== undefined &&
                h.button
                  .class("ds-button ds-button-neutral")
                  .attr("type", "button")
                  .on("click", Message.InspectTrace({ traceId }))
                  .children("View trace"),
            ),
        }),
    ),
});

export const Composer = ComposerComponent.pipe(
  Component.provide(Compose.layer, {
    server: false,
  }),
);
