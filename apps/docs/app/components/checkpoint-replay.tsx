import { Array as Arr, Number as Num, Option } from "effect";
import {
  ArrowLeft,
  ArrowRight,
  ListChecks,
  Pause,
  Play,
  Search,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import { ExperimentReset, ExperimentResult } from "./experiment-options";
import {
  available,
  events,
  hint,
  modes,
  replay,
  type Checkpoint,
  type Mode,
} from "./replay-model";
import "./marbles.css";
import "./checkpoint-replay.css";

function snapshot(event: Checkpoint) {
  return `seq ${event.seq} · ${event.text}`;
}

type Gesture = { id: number; x: number; y: number; dragging: boolean };

function ServerEvents({
  start,
  mode,
  active,
  onSelect,
}: {
  start: Checkpoint;
  mode: Mode;
  active: number;
  onSelect: (event: Checkpoint) => void;
}) {
  const slider = useRef<HTMLInputElement>(null);
  const gesture = useRef<Gesture>(null);
  const hintId = useId();

  function selectAt(event: PointerEvent<HTMLDivElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const index = Math.floor(((event.clientX - left) * events.length) / width);

    const next =
      events[Num.clamp(index, { minimum: 0, maximum: events.length - 1 })];

    if (next && next !== start) onSelect(next);
  }

  // The native range handles keys and assistive technology. For touch,
  // wait for a tap or horizontal drag so scrolling never moves the ring.
  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const dragging = event.pointerType === "mouse";
    gesture.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      dragging,
    };

    if (dragging) {
      slider.current?.focus({ preventScroll: true });
      selectAt(event);
    }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;

    if (!drag || drag.id !== event.pointerId) return;

    if (!drag.dragging) {
      const dx = Math.abs(event.clientX - drag.x);
      const dy = Math.abs(event.clientY - drag.y);

      if (Math.max(dx, dy) < 8) return;

      if (dy >= dx) {
        gesture.current = null;

        return;
      }

      drag.dragging = true;
    }

    selectAt(event);
  }

  return (
    <div
      className="checkpoint-track"
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={(event) => {
        const drag = gesture.current;

        if (
          drag?.id === event.pointerId &&
          (drag.dragging || Math.abs(event.clientY - drag.y) < 8)
        )
          selectAt(event);
      }}
      onLostPointerCapture={() => {
        gesture.current = null;
      }}
    >
      <div className="marble-lane checkpoint-input" aria-hidden="true">
        {Arr.map(events, ({ seq, label }) => {
          const missing = mode === "Drop 4" && seq === 4;
          const changed = mode === "Change 3" && seq === 3;
          const edit = changed ? "“two”" : label;

          return (
            <div
              className="marble-slot"
              key={seq}
              data-past={seq < start.seq}
              data-selected={seq === start.seq}
              data-active={seq === active}
              data-missing={missing}
              data-changed={changed}
            >
              <b>{seq}</b>
              <span>{missing ? "Gap" : edit}</span>
            </div>
          );
        })}
      </div>
      <input
        type="range"
        ref={slider}
        min={1}
        max={events.length}
        value={start.seq}
        aria-label="Last saved event"
        aria-valuetext={`Event ${start.seq}, saved text ${start.text}`}
        aria-describedby={hintId}
        onChange={(event) => {
          const next = events[event.currentTarget.valueAsNumber - 1];

          if (next) onSelect(next);
        }}
      />
      <span id={hintId} className="sr-only">
        Use the arrow keys to choose a checkpoint. The server repeats that event
        first.
      </span>
    </div>
  );
}

export function CheckpointReplay() {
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

  return (
    <>
      <p>
        Move the ring to choose a checkpoint. <strong>Replay</strong> follows
        each write to <code>bob.json</code>. For a single event, use{" "}
        <strong>Inspect</strong> to see why the file stays unchanged.
      </p>
      <ReplayExperiment />
    </>
  );
}

function inspectEvent(mode: Mode) {
  if (mode === "Change 3")
    return {
      title: "Changed event 3",
      detail:
        "The sequence number matches, but “two” changes the hash. The consumer stops and keeps “one”.",
    };

  if (mode === "Drop 4")
    return {
      title: "Expected event 4",
      detail:
        "Event 5 arrived first. The consumer can’t verify checkpoint 4, so it stops before deleting Bob’s post.",
    };

  return {
    title: "Skipped event 5",
    detail:
      "The sequence number and hash both match. The consumer already saved the deletion, so it skips the repeat.",
  };
}

function useReplay() {
  const control = useRef<HTMLButtonElement>(null);
  const [start, setStart] = useState<Checkpoint>(events[2]);
  const [mode, setMode] = useState<Mode>("Normal");
  // Show the complete result until the reader starts playback.
  const [index, setIndex] = useState(-1);
  const [paused, setPaused] = useState(false);
  const steps = replay(start, mode);
  const tracking = index >= 0;
  const single = steps.length === 1;
  const inspecting = single && tracking;
  const current = steps[tracking ? index : steps.length - 1] ?? steps[0];
  const playing = tracking && index < steps.length - 1;
  const active = tracking ? current.seq : 0;
  const delivered = tracking ? steps.slice(0, index + 1) : steps;

  const writes = Arr.filter(
    delivered,
    (step) => step.outcome === "Write",
  ).length;

  const count = `${writes} ${writes === 1 ? "write" : "writes"}`;
  const running = playing && !paused;

  useEffect(() => {
    const host = control.current?.ownerDocument.defaultView;

    if (!running || !host) return undefined;
    const timer = host.setTimeout(() => setIndex(index + 1), 2300);

    return () => host.clearTimeout(timer);
  }, [running, index]);

  function configure(next: Checkpoint, choice: Mode) {
    setStart(next);
    setMode(available(choice, next.seq) ? choice : "Normal");
    setIndex(-1);
    setPaused(false);
  }

  let title = `Saved through event ${current.saved.seq}`;

  if (current.outcome === "Stop") title = `Stopped at event ${current.seq}`;

  if (current.outcome === "Skip")
    title = tracking ? `Skipped event ${start.seq}` : "Already up to date";

  const detail =
    !tracking && current.outcome === "Write"
      ? `The consumer skips the matching event ${start.seq}. ${start.seq < 4 ? "Event 4 clears the text. " : ""}Event 5 deletes the post.`
      : current.detail;

  function toggle() {
    if (playing) setPaused(!paused);
    else setIndex(inspecting ? -1 : 0);
  }

  return {
    controls: {
      start,
      mode,
      playing,
      paused,
      single,
      inspecting,
      configure,
      control,
      toggle,
    },
    board: {
      start,
      mode,
      active,
      current,
      delivered,
      count,
      onSelect: (next: Checkpoint) => configure(next, mode),
    },
    result: inspecting ? inspectEvent(mode) : { title, detail },
  };
}

function ReplayExperiment() {
  const { controls, board, result } = useReplay();
  const { start, mode, playing, paused } = controls;
  const { current, count } = board;

  return (
    <div className="text-base">
      <Card
        render={<section />}
        aria-label="Checkpoint replay"
        className="ds-experiment gap-0 py-0"
      >
        <ReplayControls {...controls} />
        <ReplayBoard {...board} />
        <div className="ds-experiment-compare">
          <div>
            <strong>
              Before<span className="ds-optional"> replay</span>
            </strong>
            <samp>{snapshot(start)}</samp>
          </div>
          <ArrowRight aria-hidden="true" size={22} />
          <div>
            <strong>
              Saved<span className="ds-optional"> now</span>
            </strong>
            <samp>{snapshot(current.saved)}</samp>
          </div>
        </div>
        <ExperimentResult>
          <strong>{result.title}</strong>
          <p>{result.detail}</p>
          <span className="sr-only">
            {paused && "Paused. "}Saved now {snapshot(current.saved)}. {count}.
          </span>
        </ExperimentResult>
      </Card>
      <p className="mt-4 text-[0.94rem] text-muted-foreground">
        {playing
          ? "Pause to inspect the saved post. Move the ring to try another checkpoint."
          : hint(start.seq, mode)}
      </p>
    </div>
  );
}

function ReplayBoard({
  start,
  mode,
  active,
  current,
  delivered,
  count,
  onSelect,
}: ReturnType<typeof useReplay>["board"]) {
  const line: React.CSSProperties & { "--end": string } = {
    "--end": `${((current.seq - 0.5) * 100) / events.length}%`,
  };

  return (
    <div className="ds-experiment-board checkpoint-board">
      <div className="checkpoint-caption">
        <strong>Server events</strong>
        <span className="font-mono text-focus">cursor={start.seq}</span>
      </div>
      <ServerEvents
        start={start}
        mode={mode}
        active={active}
        onSelect={onSelect}
      />
      <div className="marble-rule">
        <ListChecks aria-hidden="true" size={18} className="text-focus" />
        {active ? current.rule : "Check hash, then sequence"}
      </div>
      <div
        className="marble-lane checkpoint-output"
        aria-hidden="true"
        data-stopped={current.outcome === "Stop"}
        style={line}
      >
        {Arr.map(events, ({ seq, value }) => {
          const outcome = Option.getOrUndefined(
            Arr.findFirst(delivered, (step) => step.seq === seq),
          )?.outcome;

          return (
            <div
              className="marble-slot"
              data-outcome={outcome}
              data-active={seq === active}
              key={seq}
            >
              {outcome === "Write" && <b>{seq}</b>}
              {outcome === "Stop" && <X strokeWidth={4} />}
              <span>{outcome === "Write" ? value : outcome}</span>
            </div>
          );
        })}
      </div>
      <div className="checkpoint-caption mt-3">
        <strong>Writes to bob.json</strong>
        <span>{count}</span>
      </div>
    </div>
  );
}

function replayAction({
  playing,
  paused,
  single,
  inspecting,
}: ReturnType<typeof useReplay>["controls"]) {
  if (inspecting) return { Icon: ArrowLeft, label: "Back" };

  if (single) return { Icon: Search, label: "Inspect" };

  if (playing && !paused) return { Icon: Pause, label: "Pause" };

  return { Icon: Play, label: paused ? "Resume" : "Replay" };
}

function ReplayControls(controls: ReturnType<typeof useReplay>["controls"]) {
  const { start, mode, single, configure, control, toggle } = controls;
  const group = useId();
  const { Icon, label } = replayAction(controls);

  return (
    <div className="ds-experiment-controls">
      <Button ref={control} className="w-28 px-1" onClick={toggle}>
        <Icon
          aria-hidden="true"
          size={16}
          fill={single ? "none" : "currentColor"}
        />
        {label}
      </Button>
      <div className="ds-options" role="radiogroup" aria-label="Server replay">
        {Arr.map(modes, (choice) => (
          <label key={choice}>
            <input
              type="radio"
              name={group}
              checked={mode === choice}
              disabled={!available(choice, start.seq)}
              onChange={() => configure(start, choice)}
            />
            {choice}
          </label>
        ))}
      </div>
      <ExperimentReset
        label="Reset replay"
        onClick={() => configure(events[2], "Normal")}
      />
    </div>
  );
}
