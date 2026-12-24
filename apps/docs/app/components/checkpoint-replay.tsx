import {
  ArrowRight,
  Ban,
  FileJson,
  RadioTower,
  RotateCcw,
  SkipForward,
} from "lucide-react";
import { useEffect, useReducer, useRef, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import "./checkpoint-replay.css";

// These fixtures represent the complete events in replay.mjs, including the
// alternate third event in conflict mode. Only display the fields we need.
const edit = { seq: 3, text: '"See you at one"' } as const;
const conflict = { seq: 3, text: '"See you at two"' } as const;
const clear = { seq: 4, text: '""' } as const;
const remove = { seq: 5, text: "null" } as const;

type Delivery = typeof edit | typeof conflict | typeof clear | typeof remove;

type Action = Delivery | "reconnect" | "reset";

type Consumer = {
  saved: Delivery;
  received?: Delivery;
  outcome: "waiting" | "duplicate" | "conflict" | "gap" | "written";
};

const initial: Consumer = { saved: edit, outcome: "waiting" };

function transition(state: Consumer, action: Action): Consumer {
  const { saved, outcome } = state;

  if (action === "reset") return initial;

  if (action === "reconnect") return { saved, outcome: "waiting" };

  if (outcome === "gap" || outcome === "conflict" || saved.seq === 5) {
    return state;
  }

  if (action.seq === saved.seq) {
    // In the simulation, resending the same fixture stands for a matching hash.
    return {
      saved,
      received: action,
      outcome: action === saved ? "duplicate" : "conflict",
    };
  }

  if (outcome === "waiting" || action.seq !== saved.seq + 1) {
    return { saved, received: action, outcome: "gap" };
  }

  return { saved: action, received: action, outcome: "written" };
}

type Choice = [label: string, action: Action];

type View = {
  title: string;
  detail: string;
  choices: [Choice, Choice?];
};

function describe({ saved, outcome }: Consumer): View {
  switch (outcome) {
    case "waiting":
      return {
        title: `Waiting for event ${saved.seq}`,
        detail:
          "The cursor comes from bob.json. The server repeats the saved event first.",
        choices:
          saved.seq === 3
            ? [
                ["Resend 3", saved],
                ["Change 3", conflict],
              ]
            : [["Resend 4", saved]],
      };
    case "conflict":
      return {
        title: "Changed event at 3",
        detail:
          "The hash differs. The consumer stops before the new text can overwrite Bob’s post.",
        choices: [["Retry from 3", "reconnect"]],
      };
    case "gap":
      return {
        title: "Missing event 4",
        detail:
          "The consumer expected 4 and got 5. It stops before applying the deletion.",
        choices: [["Retry from 3", "reconnect"]],
      };
    case "duplicate":
      return {
        title: `Skipped duplicate ${saved.seq}`,
        detail: `The hash matches. The consumer skips the write and waits for event ${saved.seq + 1}.`,
        choices:
          saved.seq === 3
            ? [
                ["Send 4", clear],
                ["Skip to 5", remove],
              ]
            : [["Send 5", remove]],
      };
    default:
      if (saved.seq === 4) {
        return {
          title: "Saved event 4",
          detail:
            "Bob cleared the text. The post still exists. Reconnect to check the new cursor.",
          choices: [
            ["Send 5", remove],
            ["Reconnect", "reconnect"],
          ],
        };
      }

      return {
        title: "Replay complete",
        detail:
          "Bob deleted the post. The consumer saved null and checkpoint 5 together.",
        choices: [["Start again", "reset"]],
      };
  }
}

function ReplayDiagram({ saved, received, outcome }: Consumer) {
  const stopped = outcome === "gap" || outcome === "conflict";
  const Signal = stopped ? Ban : ArrowRight;

  return (
    <div className="checkpoint-track">
      <div className="checkpoint-source">
        <strong>
          <RadioTower aria-hidden="true" size={18} />
          Replay server
        </strong>
        {received ? (
          <span>
            Event {received.seq}
            <b>{received.text}</b>
          </span>
        ) : (
          <span>
            Resume request<b>cursor={saved.seq}</b>
          </span>
        )}
      </div>
      <div
        className="checkpoint-signal"
        aria-hidden="true"
        data-outcome={outcome}
      >
        {outcome === "duplicate" ? <SkipForward /> : <Signal />}
      </div>
      <div className="checkpoint-file">
        <strong>
          <FileJson aria-hidden="true" size={18} />
          bob.json
        </strong>
        <span>
          Checkpoint {saved.seq}
          <b>{saved.text}</b>
        </span>
      </div>
    </div>
  );
}

export function CheckpointReplay() {
  const [state, dispatch] = useReducer(transition, initial);
  const primaryButton = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => setReady(true), []);

  if (!ready) {
    return (
      <ul aria-label="Checkpoint replay">
        <li>
          With <code>cursor=3</code>, the consumer skips event 3 if its hash
          matches. If the hash differs, it stops at checkpoint 3.
        </li>
        <li>
          If event 5 arrives before event 4, the consumer keeps checkpoint 3 and
          Bob’s original edit.
        </li>
        <li>
          Event 4 saves an empty string. A reconnect now uses{" "}
          <code>cursor=4</code>. Event 5 deletes the post and saves{" "}
          <code>null</code>.
        </li>
      </ul>
    );
  }

  const {
    title,
    detail,
    choices: [primary, alternate],
  } = describe(state);

  function send(action: Action) {
    // The alternate button disappears on a stop or a reconnect.
    primaryButton.current?.focus({ preventScroll: true });
    dispatch(action);
  }

  return (
    <Card
      render={<section />}
      aria-label="Checkpoint replay"
      className="checkpoint gap-0 py-0 text-base"
    >
      <div role="status" aria-atomic="true">
        <ReplayDiagram {...state} />
        <div className="checkpoint-event">
          <strong className="text-xl">{title}</strong>
          <p>{detail}</p>
        </div>
      </div>
      <div className="checkpoint-controls">
        <Button ref={primaryButton} onClick={() => dispatch(primary[1])}>
          {primary[0]}
        </Button>
        {alternate && (
          <Button variant="neutral" onClick={() => send(alternate[1])}>
            {alternate[0]}
          </Button>
        )}
        {primary[1] !== "reset" && (
          <Button
            variant="ghost"
            className="checkpoint-reset ml-auto"
            aria-label="Reset replay"
            onClick={() => send("reset")}
          >
            <RotateCcw size={16} aria-hidden="true" /> <span>Reset</span>
          </Button>
        )}
      </div>
    </Card>
  );
}
