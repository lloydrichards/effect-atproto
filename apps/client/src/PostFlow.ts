import {
  Array as Arr,
  Effect,
  Option,
  Schema,
  Stream,
  String as Text,
} from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { postTraceTiming } from "./PostCriticalPath";
import { aliceCreate as trace, publishId } from "./RecordedTrace";

const repository = "https://github.com/lloydrichards/proj_effect-atproto";
const stage = Schema.Literals(["Alice", "Bob", "Relay", "AppView", "Browser"]);

const stageByService = {
  "pds-a": "Alice",
  "pds-b": "Bob",
  relay: "Relay",
  appview: "AppView",
  browser: "Browser",
} as const;

const { path } = postTraceTiming(trace, publishId);

const ms = (value: number) =>
  value.toFixed(value < 10 && value > 0 ? 1 : 0) + " ms";

const Message = UiSchema.TaggedEnum({
  Select: { service: stage },
  Inspect: { service: stage, name: Schema.String },
  ToggleTrace: {},
  ToggleReplay: {},
  Advance: {},
});

const services = {
  Alice: {
    text: "Alice’s personal data server (PDS) saves her post and signs the commit.",
    file: "pds/src/pds/Repository.ts",
  },
  Bob: {
    text: "Bob’s PDS has its own signing key and sends commits to the same Relay.",
    file: "relay/src/Relay.ts",
  },
  Relay: {
    icon: "M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 5c5 0 3 7 8 7-5 0-3 7-8 7",
    text: "The Relay verifies signatures from both servers and combines their commits into one stream.",
    file: "relay/src/Verify.ts",
  },
  AppView: {
    icon: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
    text: "AppView indexes posts, edits and deletions to build the shared timeline.",
    file: "appview/src/Projection.ts",
  },
  Browser: {
    icon: "M2 4h20v16H2zM2 9h20M5 6.5h1M8 6.5h1",
    text: "The browser posts to a PDS, then checks AppView.",
    file: "client/src/Timeline.ts",
  },
} as const;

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

class RevealRecording extends Command.Service<RevealRecording>()(
  "client/RevealRecording",
  { args: { replay: Schema.Boolean }, success: Schema.Void },
) {
  static readonly layer = this.toLayer(({ replay }) =>
    Effect.sync(() => {
      // Reveal the whole waterfall when it fits on a short screen.
      window.requestAnimationFrame(() => {
        const chart = document.getElementById("recorded-trace");

        if (!chart) return;

        const { bottom, height } = chart.getBoundingClientRect();
        const diagram = document.getElementById("post-flow");

        if (replay && diagram) {
          // Keep Stop accessible even if enlarged text makes the diagram taller than the screen.
          const top = diagram.getBoundingClientRect().top;
          const control = diagram.querySelector(".recording-replay");

          if (
            control &&
            control.getBoundingClientRect().bottom - top >
              window.innerHeight - 32
          )
            control.scrollIntoView({ block: "end" });
          else if (
            top < 0 ||
            (bottom > window.innerHeight &&
              bottom - top > window.innerHeight - 32)
          )
            diagram.scrollIntoView({ block: "start" });
          else if (bottom > window.innerHeight)
            chart.scrollIntoView({ block: "nearest" });

          return;
        }

        if (bottom <= window.innerHeight) return;

        chart.scrollIntoView({
          block: height > window.innerHeight ? "start" : "nearest",
        });

        const toggle = document.activeElement;

        if (
          toggle?.matches(".recording-toggle") &&
          toggle.getBoundingClientRect().top < 0
        )
          chart.focus({ preventScroll: true });
      });
    }),
  );
}

const PostFlowComponent = Html.component({
  name: "PostFlow",
  model: Schema.Struct({
    selected: stage,
    recording: Schema.Boolean,
    inspected: Schema.NullOr(Schema.String),
    replay: Schema.NullOr(Schema.Int),
  }),
  message: Message,
});

const recordedJourney = () => {
  if (!path) return undefined;

  const { publish, write, relay, appview, read } = path.spans;

  const wait = Option.getOrUndefined(
    Arr.findFirst(path.steps, (step) => step.kind === "wait"),
  );

  if (!wait) return undefined;

  const waitShare = Math.round((100 * wait.durationMs) / path.durationMs) + "%";

  const steps = [
    {
      ...publish,
      action: "Publish post",
      caption: "Alice publishes a post in her browser.",
      edge: "publish",
    },
    {
      ...write,
      action: "Sign and save",
      caption: "PDS A saves the post and signs the commit.",
      edge: "commit",
    },
    {
      ...relay,
      action: "Verify and store",
      caption: "The Relay verifies and stores the commit.",
      edge: "index-post",
    },
    {
      ...appview,
      action: "Index post",
      caption: "AppView indexes the post for the timeline.",
      edge: "none",
    },
    {
      name: null,
      service: "browser",
      action: "Wait for next poll",
      caption: "Waiting for the next poll took " + waitShare + " of the time.",
      edge: "none",
      startMs: read.startMs - wait.durationMs,
      durationMs: wait.durationMs,
    },
    {
      ...read,
      action: "Read timeline",
      caption: "The browser reads the post from AppView.",
      edge: "return",
    },
  ] as const;

  return { steps, waitShare, durationMs: path.durationMs };
};

const journey = recordedJourney();

const waterfall = PostFlowComponent.fragment(
  (
    h,
    {
      selected,
      inspected,
      replay,
    }: {
      selected: typeof stage.Type;
      inspected: string | null;
      replay: number | null;
    },
  ) => {
    if (!journey) return h.p("Recording unavailable.");

    const { steps, waitShare, durationMs } = journey;

    return h.section
      .class("recording")
      .attr("aria-label", "Recorded trace")
      .children(
        h.div
          .class("recording-axis")
          .attr("aria-hidden", "true")
          .children(
            h.span("Service"),
            h.span("Action"),
            h.div.children(
              h.span("0 ms"),
              h.span(ms(durationMs / 2)),
              h.span(ms(durationMs)),
            ),
            h.span("Duration"),
          ),
        h.ol
          .class("recording-steps")
          .attr("aria-label", "Post journey")
          .children(
            Arr.map(steps, (step, index) => {
              const stageName = stageByService[step.service];
              const expanded = inspected !== null && inspected === step.name;

              const highlight =
                replay === null
                  ? selected === stageName && (inspected === null || expanded)
                  : replay === index;

              const label = stageName === "Alice" ? "PDS A" : stageName;
              const start = step.startMs - steps[0].startMs;

              const contents = [
                h.strong(label),
                h.span(step.action),
                h.svg
                  .class("recording-track")
                  .attr("aria-hidden", "true")
                  .children(
                    h.rect.attrs({
                      x: (start * 100) / durationMs + "%",
                      width: (step.durationMs * 100) / durationMs + "%",
                      height: "100%",
                    }),
                  ),
                h.span
                  .class("recording-duration")
                  .children(ms(step.durationMs)),
              ];

              return h.li
                .key(step.action)
                .attr("aria-current", replay === index ? "step" : "false")
                .children(
                  step.name === null
                    ? h.div
                        .class("recording-row recording-wait")
                        .attr("data-highlight", String(replay === index))
                        .children(contents)
                    : h.button
                        .class("recording-row")
                        .attrs({
                          type: "button",
                          "aria-expanded": expanded ? "true" : "false",
                          "data-highlight": String(highlight),
                        })
                        .on(
                          "click",
                          Message.Inspect({
                            service: stageName,
                            name: step.name,
                          }),
                        )
                        .children(contents),
                  expanded &&
                    h.div
                      .class("recording-detail")
                      .children(
                        h.span("OpenTelemetry · ", h.code(step.name)),
                        h.span(ms(start), " – ", ms(start + step.durationMs)),
                        h.a
                          .attrs({ href: "#post-flow", rel: "external" })
                          .children("Show in diagram"),
                      ),
                );
            }),
          ),
        h.p
          .class("recording-summary")
          .children(
            h.strong("Visible in ", ms(durationMs), ". "),
            "The browser spent ",
            waitShare,
            " of that time waiting for the next timeline check.",
          ),
      );
  },
);

/** Explore the two PDSes and connect Alice’s recorded spans to their services. */
export const PostFlow = PostFlowComponent.make({
  init: () => ({
    selected: "Browser",
    recording: false,
    inspected: null,
    replay: null,
  }),
  update: {
    Select: ($, { service }) =>
      $.evolve({ selected: service, inspected: null, replay: null }),
    Inspect: ($, { service, name }) =>
      $.evolve({
        selected: service,
        replay: null,
        inspected: $.model.inspected === name ? null : name,
      }),
    ToggleTrace: ($) =>
      $.model.recording
        ? $.evolve({ recording: false, inspected: null, replay: null })
        : $.evolve({ recording: true }).run(
            RevealRecording.make({ replay: false }).pipe(Command.asNoop),
          ),
    ToggleReplay: ($) =>
      $.model.replay !== null
        ? $.evolve({ replay: null })
        : $.evolve({
            recording: true,
            inspected: null,
            selected: "Browser",
            replay: 0,
          }).run(RevealRecording.make({ replay: true }).pipe(Command.asNoop)),
    Advance: ($) => {
      const index = $.model.replay;
      const next = index === null ? undefined : journey?.steps[index + 1];

      return index === null || !next
        ? $.evolve({ replay: null })
        : $.evolve({
            replay: index + 1,
            selected: stageByService[next.service],
          });
    },
  },
  // Give short spans a readable beat. The waterfall retains their measured durations.
  subscriptions: ({ model }) => [
    model.replay !== null &&
      Subscription.make("replay", model.replay, (index) =>
        Stream.fromEffect(
          Effect.as(
            Effect.sleep(
              journey?.steps[index]?.name === null
                ? "2400 millis"
                : "1500 millis",
            ),
            Message.Advance(),
          ),
        ),
      ),
  ],
  view: (h, { selected, recording, inspected, replay }) => {
    const current = replay === null ? undefined : journey?.steps[replay];
    const service = services[selected];

    const node = (name: typeof stage.Type) =>
      h.button
        .class("flow-node")
        .attr("data-node", name)
        .attrs({
          type: "button",
          "aria-pressed": selected === name ? "true" : "false",
        })
        .on("click", Message.Select({ service: name }))
        .children(
          name === "Alice" || name === "Bob"
            ? portrait(h, name)
            : icon(h, services[name].icon),
          h.span.children(
            name,
            name === "Alice" && h.small("PDS A"),
            name === "Bob" && h.small("PDS B"),
          ),
        );

    const arrow = (step: string) =>
      h.span.class("flow-arrow " + step).attr("aria-hidden", "true");

    return h.header.class("demo-header").children(
      h.div
        .class("demo-heading")
        .children(
          h.h1("Effect ", h.span("×"), " AT Protocol"),
          source(h, "GitHub", repository),
        ),
      h.p("Two independent servers, one shared timeline."),
      h.div
        .class("diagram")
        .attrs({ id: "post-flow", tabindex: "-1" })
        .children(
          h.p
            .class("sr-only")
            .attr("id", "post-route")
            .children(
              "The browser publishes to Alice’s or Bob’s PDS. The Relay verifies the commit. AppView indexes the post, and the browser reads the updated timeline from AppView.",
            ),
          h.div
            .class("flow")
            .attrs({
              role: "group",
              "data-signal": current?.edge ?? "idle",
              "aria-label": "Explore the post flow",
              "aria-describedby": "post-route",
            })
            .children(
              node("Browser"),
              arrow("publish"),
              h.div.class("publishers").children(node("Alice"), node("Bob")),
              arrow("commit"),
              node("Relay"),
              arrow("index-post"),
              node("AppView"),
              h.span
                .class("flow-return")
                .attr("aria-hidden", "true")
                .children(h.span("Timeline read")),
            ),
          h.div
            .class("flow-info")
            .attrs({ "aria-live": "polite", "aria-atomic": "true" })
            .children(
              current && journey && replay !== null
                ? [
                    h.p.children(
                      h.strong(
                        String(replay + 1),
                        " / ",
                        String(journey.steps.length),
                      ),
                      "  ",
                      current.caption,
                    ),
                    h.strong(ms(current.durationMs)),
                  ]
                : [
                    h.p(
                      recording && selected === "Bob"
                        ? "Bob publishes independently. Only Alice’s server took part in this recording."
                        : service.text,
                    ),
                    source(
                      h,
                      Text.split(service.file, "/").at(-1) ?? service.file,
                      repository + "/blob/main/apps/" + service.file,
                    ),
                    recording &&
                      h.a
                        .class("flow-spans")
                        .attrs({ href: "#recorded-trace", rel: "external" })
                        .children("Go to spans"),
                  ],
            ),
          h.div.class("recording-bar").children(
            h.span
              .class("recording-label")
              .children(
                h.strong("Recorded trace"),
                h.span(current ? "Step by step" : "Alice via PDS A"),
              ),
            journey &&
              h.button
                .class("recording-replay")
                .attrs({
                  type: "button",
                  "aria-controls": "post-flow recorded-trace",
                })
                .on("click", Message.ToggleReplay())
                .children(
                  icon(h, current ? "M5 5h14v14H5z" : "M6 4l13 8-13 8z"),
                  current ? "Stop" : "Replay",
                ),
            h.button
              .class("recording-toggle")
              .attrs({
                type: "button",
                "aria-expanded": recording ? "true" : "false",
                "aria-controls": "recorded-trace",
              })
              .on("click", Message.ToggleTrace())
              .children(
                recording ? "Hide trace" : "Inspect spans",
                icon(h, recording ? "M5 15l7-7 7 7" : "M5 9l7 7 7-7"),
              ),
          ),
          h.div
            .attrs({ id: "recorded-trace", tabindex: "-1" })
            .children(
              recording && waterfall(h, { selected, inspected, replay }),
            ),
        ),
    );
  },
}).pipe(Component.provide(RevealRecording.layer, { server: false }));
