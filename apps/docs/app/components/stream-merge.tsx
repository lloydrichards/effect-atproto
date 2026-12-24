import { useAtomValue } from "@effect/atom-react/Hooks";
import { Array as Arr, Duration, Effect, Option, Order, Stream } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { GitMerge, Play, Plus, RotateCcw, SkipForward, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import { Tooltip } from "./atoms/tooltip";
import { ExperimentOptions } from "./experiment-options";
import "./marbles.css";
import "./stream-merge.css";

const times = [1, 2, 3, 4, 5] as const;
const modes = ["Post", "Failure"] as const;

type Mode = (typeof modes)[number];

type Arrival = 1 | 3 | 5;

type Selection = { at: Arrival; mode: Mode; play: boolean };

type Frame = { at: number; id: "A" | "B1" | "B2" | "Stop" };

const initial: Selection = { at: 3, mode: "Post", play: false };
const post: Frame = { at: 2, id: "B1" };
const edit: Frame = { at: 4, id: "B2" };

function replay({ at, mode, play }: Selection) {
  const alice: Frame = { at, id: mode === "Post" ? "A" : "Stop" };

  const schedule = Arr.sort(
    [alice, post, edit],
    Order.mapInput(Order.Number, (event: Frame) => event.at),
  );

  const preview = Arr.filter(
    schedule,
    (event) => mode === "Post" || event.at <= at,
  );

  // Only replay waits for the two local streams. The preview shows the
  // same schedule immediately, including the cutoff on a failed source.
  const first = mode === "Post" ? Effect.succeed(alice) : Effect.fail(alice);
  const source = Stream.fromEffect(Effect.delay(first, Duration.seconds(at)));

  const bob = Stream.concat(
    Stream.fromEffect(
      Effect.delay(Effect.succeed(post), Duration.seconds(post.at)),
    ),
    Stream.fromEffect(
      Effect.delay(Effect.succeed(edit), Duration.seconds(edit.at - post.at)),
    ),
  );

  const merged = Stream.merge(source, bob).pipe(
    Stream.catch((failure) => Stream.succeed(failure)),
    Stream.scan(Arr.empty<Frame>, (seen, event) => Arr.append(seen, event)),
  );

  return Atom.make(play ? merged : Stream.succeed(preview), {
    initialValue: play ? Arr.empty<Frame>() : preview,
  });
}

function AliceLane({
  at,
  mode,
  choose,
}: {
  at: Arrival;
  mode: Mode;
  choose: (time: Arrival) => void;
}) {
  const group = useId();

  return (
    <fieldset className="merge-alice">
      <legend>Alice · Choose an arrival time</legend>
      <div className="marble-lane">
        {Arr.map(times, (time) => {
          if (time === 2 || time === 4) return <div key={time} />;
          const active = time === at;

          return (
            <label key={time} className="marble-slot" data-chosen={active}>
              <input
                type="radio"
                name={group}
                aria-label={time === 1 ? "1 second" : `${time} seconds`}
                checked={active}
                onChange={() => choose(time)}
              />
              <b aria-hidden="true">
                {!active && <Plus size={17} />}
                {active && mode === "Post" && "A"}
                {active && mode === "Failure" && (
                  <X size={21} strokeWidth={3} />
                )}
              </b>
              <span>{time} s</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function Lane({
  events,
  output,
  stop,
}: {
  events: ReadonlyArray<Frame>;
  output: boolean;
  stop: number;
}) {
  const line: React.CSSProperties & { "--stop": string } = {
    "--stop": `${(stop - 0.5) * 20}%`,
  };

  return (
    <div
      className="marble-lane"
      data-ended={output && stop <= 5}
      style={line}
      aria-hidden="true"
    >
      {Arr.map(times, (time) => {
        const id = Option.getOrUndefined(
          Arr.findFirst(events, (event) => event.at === time),
        )?.id;

        return (
          <div
            className="marble-slot"
            key={time}
            data-id={id}
            data-skipped={time > stop}
          >
            {id === "Stop" && <X size={28} strokeWidth={3} />}
            {id && id !== "Stop" && <b>{id}</b>}
            {id && <span>{id === "Stop" ? "Stop" : `${time} s`}</span>}
          </div>
        );
      })}
    </div>
  );
}

function Outcome({
  events,
  playing,
}: {
  events: ReadonlyArray<Frame>;
  playing: boolean;
}) {
  const last = events.at(-1);

  const order = Arr.join(
    Arr.map(events, (event) => event.id),
    ", ",
  );

  if (playing && last?.id !== "Stop") {
    return (
      <>
        <strong>
          {last
            ? `Forwarded ${last.id} at ${last.at} s`
            : "Waiting for the first message"}
        </strong>
        <p>
          {last
            ? `The Relay has sent ${order}.`
            : "The Relay is listening to both subscriptions."}
        </p>
      </>
    );
  }

  if (last?.id === "Stop") {
    const sent = Arr.join(
      Arr.map(Arr.dropRight(events, 1), (event) => event.id),
      ", ",
    );

    return (
      <>
        <strong>SourceUnavailable at {last.at} s</strong>
        <p>
          {sent
            ? `The Relay forwarded ${sent}.`
            : "The Relay forwarded no posts."}{" "}
          Alice’s stream failed, so the Relay stopped both subscriptions.
        </p>
      </>
    );
  }

  return (
    <>
      <strong>Relay order: {order}</strong>
      <p>
        {last?.id === "A"
          ? "Bob’s post and edit both arrive before Alice’s post. The Relay forwards both without waiting for Alice."
          : "The Relay forwards each message as it arrives. Bob’s edit (B2) always follows his post (B1)."}
      </p>
    </>
  );
}

function MergeExperiment() {
  const [selection, setSelection] = useState(initial);
  const { at, mode, play } = selection;
  const atom = useMemo(() => replay(selection), [selection]);
  const result = useAtomValue(atom);
  const events = AsyncResult.isSuccess(result) ? result.value : [];
  const playing = play && result.waiting;
  const Icon = playing ? SkipForward : Play;
  const last = events.at(-1);
  const stop = last?.id === "Stop" ? last.at : 6;

  return (
    <Card
      render={<section />}
      aria-label="Merge two streams"
      className="ds-experiment gap-0 py-0 text-base"
    >
      <div className="ds-experiment-controls merge-controls">
        <Button onClick={() => setSelection({ ...selection, play: !playing })}>
          <Icon size={16} fill="currentColor" aria-hidden="true" />
          {playing ? "Skip" : "Replay"}
        </Button>
        <ExperimentOptions
          label="Alice’s stream"
          options={modes}
          value={mode}
          onSelect={(next) => setSelection({ at, mode: next, play: false })}
        />
        <Tooltip label="Reset merge">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Reset merge"
            onClick={() => setSelection(initial)}
          >
            <RotateCcw size={18} aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
      <div className="ds-experiment-board merge-board" data-playing={playing}>
        <AliceLane
          at={at}
          mode={mode}
          choose={(time) => setSelection({ at: time, mode, play: false })}
        />
        <div className="merge-bob" data-alice={at}>
          <strong>Bob · Post at 2 s, edit at 4 s</strong>
          <Lane events={[post, edit]} output={false} stop={stop} />
        </div>
        <div className="marble-rule">
          <GitMerge size={18} aria-hidden="true" />
          <samp>Stream.merge</samp>
        </div>
        <div className="merge-output">
          <Lane events={events} output stop={stop} />
        </div>
      </div>
      <div className="ds-experiment-result" role="status" aria-atomic="true">
        {AsyncResult.isFailure(result) ? (
          <strong>Couldn’t replay the streams</strong>
        ) : (
          <Outcome events={events} playing={playing} />
        )}
      </div>
    </Card>
  );
}

export function StreamMerge() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  if (!ready) return null;

  return (
    <>
      <p>
        These two local streams simulate a delayed connection. Move Alice’s post
        (A) to <strong>5 s</strong> and select <strong>Replay</strong>. Will the
        Relay forward Bob’s post (B1) and edit (B2) before Alice’s post arrives?
      </p>
      <MergeExperiment />
    </>
  );
}
