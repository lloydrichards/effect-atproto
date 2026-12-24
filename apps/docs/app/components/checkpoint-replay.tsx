import { Array as Arr } from "effect";
import {
  ArrowLeft,
  ArrowRight,
  FileJson,
  RotateCcw,
  Unplug,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import "./checkpoint-replay.css";

// The two connections in replay.mjs resume share the same third commit.
const edit = { seq: 3, text: '"See you at one"' };

const steps = [
  {
    seq: 1,
    text: "null",
    title: "Alice posts",
    detail: "Alice’s event advances the checkpoint. Bob hasn’t posted yet.",
  },
  {
    seq: 2,
    text: '"See you at noon"',
    title: "Bob posts",
    detail: "The consumer saves Bob’s text and the sequence number together.",
  },
  {
    ...edit,
    title: "Bob edits the time",
    detail:
      "The consumer saves the edit and disconnects. Resume with cursor=3.",
  },
  {
    ...edit,
    title: "Event 3 repeats",
    detail:
      "The saved hash matches. The consumer skips the duplicate without writing.",
  },
  {
    seq: 4,
    text: '""',
    title: "Bob clears the text",
    detail: "The post still exists. Its text is an empty string.",
  },
  {
    seq: 5,
    text: "null",
    title: "Bob deletes the post",
    detail: "The consumer saves null and advances the checkpoint to 5.",
  },
] as const;

export function CheckpointReplay() {
  const [index, setIndex] = useState<number>();

  useEffect(() => setIndex(0), []);

  const step = index === undefined ? undefined : steps[index];

  if (index === undefined || !step) {
    return (
      <ol aria-label="Checkpoint replay">
        {Arr.map(steps, (item, i) => (
          <li key={i}>
            <strong>{item.title}.</strong> {item.detail}{" "}
            <code>
              seq {item.seq}, text {item.text}
            </code>
          </li>
        ))}
      </ol>
    );
  }

  const last = index === steps.length - 1;
  const reconnect = index === 2;

  return (
    <Card
      render={<section />}
      aria-label="Checkpoint replay"
      className="checkpoint gap-0 py-0 text-base"
    >
      <div className="checkpoint-track">
        {Arr.map(["First run", "Resume · cursor=3"], (label, run) => (
          <div key={label} role="group" aria-label={label}>
            <span>{label}</span>
            <div className="checkpoint-events">
              {Arr.map(steps.slice(run * 3, run * 3 + 3), ({ seq }, offset) => {
                const position = run * 3 + offset;

                return (
                  <Button
                    key={seq}
                    variant={index === position ? "default" : "neutral"}
                    size="icon"
                    aria-label={`Event ${seq}`}
                    aria-current={index === position ? "step" : undefined}
                    onClick={() => setIndex(position)}
                  >
                    {seq}
                  </Button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div role="status" aria-atomic="true">
        <div className="checkpoint-event">
          <span className="sr-only">Event {step.seq}. </span>
          <strong className="text-xl">{step.title}</strong>
          <p>{step.detail}</p>
        </div>
        <div className="checkpoint-file">
          <strong className="flex items-center gap-2">
            <FileJson size={18} aria-hidden="true" /> bob.json
          </strong>
          <span className="font-mono">
            seq <b>{step.seq}</b>
          </span>
          <span className="font-mono">
            text <b>{step.text}</b>
          </span>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-3 p-4">
        <Button
          variant="neutral"
          disabled={index === 0}
          onClick={() => setIndex(index - 1)}
        >
          <ArrowLeft size={18} aria-hidden="true" /> Back
        </Button>
        <Button onClick={() => setIndex(last ? 0 : index + 1)}>
          {last && (
            <>
              Restart <RotateCcw size={18} aria-hidden="true" />
            </>
          )}
          {reconnect && (
            <>
              Reconnect <Unplug size={18} aria-hidden="true" />
            </>
          )}
          {!last && !reconnect && (
            <>
              Next event <ArrowRight size={18} aria-hidden="true" />
            </>
          )}
        </Button>
      </div>
    </Card>
  );
}
