import { Array as Arr } from "effect";
import { ArrowDownUp, Funnel, ListEnd, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import { Tooltip } from "./atoms/tooltip";
import { ExperimentOptions } from "./experiment-options";
import { events, type Checkpoint } from "./replay-model";
import "./marbles.css";
import "./stream-operators.css";

const limits = [1, 2, 3, 4, 5] as const;

type Limit = (typeof limits)[number];

const isBob = (event: Checkpoint) => event.author === "Bob";

// The replay stays open after commit 5. Only take can complete the stream.
function trace(limit: Limit, takeFirst: boolean) {
  const taken = Arr.take(takeFirst ? events : Arr.filter(events, isBob), limit);
  const output = takeFirst ? Arr.filter(taken, isBob) : taken;
  const complete = taken.length === limit;
  const end = taken.at(-1)?.seq ?? events.length;

  const printed = Arr.join(
    Arr.map(output, (event) => String(event.seq)),
    ", ",
  );

  const noun = output.length === 1 ? "event" : "events";

  const title =
    output.length === 0 ? "Nothing printed" : `Printed ${noun} ${printed}`;

  const path = { end, complete, taken, output, title };

  if (!complete) {
    return {
      ...path,
      reason:
        "The replay has only four matches. The client waits for a fifth until it times out after 10 seconds.",
    };
  }

  if (takeFirst) {
    const reason =
      limit === 1
        ? "The client takes only Alice’s commit. The filter drops it, and the stream ends before Bob’s first commit."
        : `The client takes the first ${limit} commits, including Alice’s. The filter then drops hers.`;

    return { ...path, reason };
  }

  return {
    ...path,
    reason: `The filter skips Alice’s commit. Only Bob’s commits count, so the client stops at event ${end}.`,
  };
}

type Trace = ReturnType<typeof trace>;

function Operator({ filter, limit }: { filter: boolean; limit: Limit }) {
  return (
    <div className="marble-rule">
      {filter ? (
        <>
          <Funnel size={17} />
          <samp>Stream.filter</samp> Bob only
        </>
      ) : (
        <>
          <ListEnd size={17} />
          <samp>Stream.take({limit})</samp>
        </>
      )}
    </div>
  );
}

function Diagram({
  takeFirst,
  limit,
  result,
}: {
  takeFirst: boolean;
  limit: Limit;
  result: Trace;
}) {
  const { end, complete, taken, output } = result;

  const line: React.CSSProperties & { "--stop": string } = {
    "--stop": `${(end / events.length) * 100}%`,
  };

  return (
    <div
      className="ds-experiment-board stream-board"
      aria-hidden="true"
      style={line}
    >
      <div className="marble-lane stream-input">
        {Arr.map(events, ({ seq, author }) => (
          <div className="marble-slot" key={seq} data-used={seq <= end}>
            <span>{author}</span>
            <b>{seq}</b>
          </div>
        ))}
      </div>
      {Arr.map([!takeFirst, takeFirst], (filter, step) => (
        <div key={filter ? "filter" : "take"} className="stream-step">
          <Operator filter={filter} limit={limit} />
          <div className="marble-lane stream-output" data-ended={complete}>
            {Arr.map(events, (event) => {
              const { seq } = event;
              const skip = filter && seq <= end && !isBob(event);
              const pass = (filter ? output : taken).includes(event);

              return (
                <div className="marble-slot" key={seq} data-used={skip || pass}>
                  {pass && <b>{seq}</b>}
                  {skip && <X size={26} strokeWidth={3} />}
                  {step === 1 && pass && <span>Print</span>}
                  {skip && <span>Skip</span>}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function StreamOperators() {
  const [ready, setReady] = useState(false);
  const [takeFirst, setTakeFirst] = useState(false);
  const [limit, setLimit] = useState<Limit>(1);
  useEffect(() => setReady(true), []);

  if (!ready) return null;

  const result = trace(limit, takeFirst);

  return (
    <>
      <p>
        What happens if the client counts events before it filters them? Try
        <strong> Swap order</strong>, then change the limit.
      </p>
      <Card
        render={<section />}
        aria-label="Stream operator order"
        className="ds-experiment gap-0 py-0 text-base"
      >
        <div className="ds-experiment-controls stream-controls">
          <Button
            aria-label="Swap order"
            onClick={() => setTakeFirst(!takeFirst)}
          >
            <ArrowDownUp size={18} aria-hidden="true" />{" "}
            <span>
              Swap<span className="ds-optional"> order</span>
            </span>
          </Button>
          <ExperimentOptions
            label="Limit"
            options={limits}
            value={limit}
            onSelect={setLimit}
          />
          <Tooltip label="Reset stream">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Reset stream"
              onClick={() => {
                setTakeFirst(false);
                setLimit(1);
              }}
            >
              <RotateCcw size={18} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
        <Diagram takeFirst={takeFirst} limit={limit} result={result} />
        <div className="ds-experiment-result" role="status" aria-atomic="true">
          <span className="sr-only">
            {takeFirst ? "Take then filter" : "Filter then take"}. Limit {limit}
            .{" "}
          </span>
          <strong>{result.title}</strong>
          <p>{result.reason}</p>
        </div>
      </Card>
    </>
  );
}
