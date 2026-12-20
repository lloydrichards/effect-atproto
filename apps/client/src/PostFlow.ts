import { Schema, String as Text } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

const repository = "https://github.com/lloydrichards/proj_effect-atproto";
const stage = Schema.Literals(["Alice", "Bob", "Relay", "AppView"]);
const Message = UiSchema.TaggedEnum({ Select: { service: stage } });

const services = {
  Alice: {
    title: "Alice publishes",
    text: "Alice’s personal data server (PDS) signs a commit and saves it with the outgoing event in one SQLite transaction.",
    file: "pds/src/pds/Repository.ts",
  },
  Bob: {
    title: "Bob publishes independently",
    text: "Bob’s personal data server has its own database and signing key. The Relay reads his commits over a separate WebSocket.",
    file: "relay/src/Relay.ts",
  },
  Relay: {
    title: "The Relay verifies commits",
    text: "The Relay checks signatures from both servers and combines verified commits into one stream. Failed checks become typed errors.",
    file: "relay/src/Verify.ts",
  },
  AppView: {
    title: "The AppView builds the timeline",
    text: "The AppView uses Effect Schema to decode posts and indexes edits and deletions. This page reads the index over XRPC.",
    file: "appview/src/Projection.ts",
  },
};

/** Match demo identities by DID so post text can never select an author. */
export const demoAuthors = new Map<string, "Alice" | "Bob">([
  ["did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", "Alice"],
  ["did:plc:bbbbbbbbbbbbbbbbbbbbbbbb", "Bob"],
]);

/** Use the same pixel portraits in the diagram and the live timeline. */
export const portrait = <M>(h: Html.H<M>, name: "Alice" | "Bob") =>
  h.svg
    .class("portrait " + Text.toLowerCase(name))
    .attrs({
      viewBox: "0 0 20 20",
      fill: "currentColor",
      "aria-hidden": "true",
    })
    .children(
      h.path.attrs({
        "fill-rule": "evenodd",
        d:
          name === "Alice"
            ? "M3 4h2v1h2v2h6V5h2V4h2v10h-2v2H5v-2H3z M6 9v3h2V9z M12 9v3h2V9z M9 13v1h2v-1z"
            : "M9 3h2v3h4v2h2v2h1v3h-1v1h-2v2H5v-2H3v-1H2v-3h1V8h2V6h4z M5 9v4h10V9z M7 10h2v2H7z M11 10h2v2h-2z",
      }),
    );

const icon = <M>(h: Html.H<M>, path: string) =>
  h.svg
    .attrs({
      viewBox: "0 0 24 24",
      stroke: "currentColor",
      "stroke-width": "1.7",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      fill: "none",
      "aria-hidden": "true",
    })
    .children(h.path.attr("d", path));

const source = <M>(h: Html.H<M>, label: string, url: string) =>
  h.a
    .class("source-link")
    .attr("href", url)
    .children(label, icon(h, "M6 18 18 6M6 6h12v12"));

const connection = <M>(h: Html.H<M>, path: string) =>
  h.svg
    .class("connection")
    .attrs({
      viewBox: "0 0 100 100",
      preserveAspectRatio: "none",
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
    })
    .children(
      h.path.attrs({ d: path, "vector-effect": "non-scaling-stroke" }),
      h.path
        .class("signal")
        .attrs({ d: path, "vector-effect": "non-scaling-stroke" }),
    );

/** Explain the fixed demo topology without implying that the viewer receives live traces. */
export const PostFlow = Html.component({
  name: "PostFlow",
  model: stage,
  message: Message,
}).make({
  init: () => "Relay",
  update: {
    Select: (_, { service }) => service,
  },
  view: (h, selected) => {
    const service = services[selected];

    const node = (name: typeof stage.Type) =>
      h.button
        .class("flow-node")
        .attrs({
          type: "button",
          "aria-pressed": selected === name ? "true" : "false",
        })
        .on("click", Message.Select({ service: name }))
        .children(
          name === "Alice" || name === "Bob"
            ? portrait(h, name)
            : icon(
                h,
                name === "Relay"
                  ? "M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 5c5 0 3 7 8 7-5 0-3 7-8 7"
                  : "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
              ),
          h.span.children(
            name,
            name === "Alice" && h.small("PDS A"),
            name === "Bob" && h.small("PDS B"),
          ),
        );

    return h.header.class("demo-header").children(
      h.div
        .class("demo-heading")
        .children(
          h.h1("Effect ", h.span("×"), " AT Protocol"),
          source(h, "GitHub", repository),
        ),
      h.p(
        "Two independent servers, one shared timeline. Select a service to see how it works.",
      ),
      h.div.class("diagram").children(
        h.div
          .class("flow")
          .attr("role", "group")
          .attr("aria-label", "Explore the post flow")
          .children(
            h.div.class("publishers").children(node("Alice"), node("Bob")),
            connection(h, "M0 22C55 22 45 50 100 50M0 78C55 78 45 50 100 50"),
            node("Relay"),
            connection(h, "M0 50H100"),
            node("AppView"),
          ),
        h.div
          .class("flow-info")
          .attr("aria-live", "polite")
          .children(
            h.div(h.strong(service.title), h.p(service.text)),
            source(
              h,
              Text.split(service.file, "/").at(-1) ?? service.file,
              repository + "/blob/main/apps/" + service.file,
            ),
          ),
      ),
    );
  },
});
