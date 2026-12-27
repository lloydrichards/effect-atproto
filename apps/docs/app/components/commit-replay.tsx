import { useAtomValue } from "@effect/atom-react/Hooks";
import { Array as Arr, Effect, Option, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { Car, LexCbor } from "@effect-atproto/core";
import { ArrowRight, CornerDownRight, StepForward } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "./atoms/button";
import { Card } from "./atoms/card";
import { Skeleton } from "./atoms/skeleton";
import {
  ExperimentOptions,
  ExperimentReset,
  ExperimentResult,
} from "./experiment-options";
import "./marbles.css";
import "./commit-replay.css";

const options = ["Missing", "Present"] as const;

type Availability = (typeof options)[number];

const posts = ["A", "B"] as const;

type Values = Record<(typeof posts)[number], string>;

const original: Values = { A: "Noon", B: "Park" };

const post = LexCbor.from(
  Schema.Struct({
    $type: Schema.Literal("app.bsky.feed.post"),
    text: Schema.String,
    createdAt: Schema.String,
  }),
);

// The CIDs belong to the two encoded post records. Car.write checks each
// included block. The second operation still names B when its block is absent.
const sample = Effect.fnUntraced(function* (text: string, id: string) {
  const cid = yield* Schema.decodeEffect(LexCbor.CidLinkFromString)(id);

  const bytes = yield* Schema.encodeEffect(post)({
    $type: "app.bsky.feed.post",
    text,
    createdAt: "2026-01-02T12:00:00.000Z",
  });

  return { cid, bytes };
});

const replay = Atom.family((availability: Availability) =>
  Atom.make(
    Effect.gen(function* () {
      const A = yield* sample(
        "1 pm",
        "bafyreidt6t3mk4nal42ez552oa5vum3vapgdk7jxyevylp4zigfcp3pk6q",
      );

      const B = yield* sample(
        "Pier",
        "bafyreibnahoqj2redkoajykzh6oozhwmsswtpw4rqf5cb3u7t5s2xbdzjy",
      );

      const blocks = yield* Car.write(
        [A.cid],
        availability === "Missing" ? [A] : [A, B],
      );

      const archive = yield* Car.read(blocks, { cborOnly: true });
      const first = yield* Effect.fromOption(archive.get(A.cid));
      const a = yield* Schema.decodeEffect(post)(first);
      const second = archive.get(B.cid);

      if (Option.isNone(second)) return { A: a.text };

      const b = yield* Schema.decodeEffect(post)(second.value);

      return { A: a.text, B: b.text };
    }),
  ),
);

type Step = "Preview" | "Start" | "A" | "B" | "Done";

type Edits = { A: string; B?: string };

function compare(step: Step, edits: Edits) {
  const immediate = { ...original, A: edits.A };
  const complete = edits.B !== undefined;
  const finished = { ...immediate, B: edits.B ?? original.B };

  const outcome = {
    action: "Step through",
    next: "Start",
    immediate: finished,
    staged: complete ? finished : original,
    pending: {},
  } as const;

  const frames = {
    Preview: {
      ...outcome,
      title: complete ? "Preview with both blocks" : "Preview without block B",
      reason: complete
        ? "Both strategies can save both edits. Step through to see when each map changes."
        : "Only the staged map keeps both originals. Step through to see why.",
    },
    Start: {
      action: "Decode A",
      next: "A",
      immediate: original,
      staged: original,
      pending: {},
      title: "Both maps start with Noon and Park",
      reason:
        "Bob edits the time in post A and the meeting place in post B. Both edits belong to one commit.",
    },
    A: {
      action: "Decode B",
      next: complete ? "B" : "Done",
      immediate,
      staged: original,
      pending: { A: edits.A },
      title: "A decodes to 1 pm",
      reason:
        "The first map already shows 1 pm. The second still shows Noon while the edit waits in pending.",
    },
    B: {
      action: "Apply both",
      next: "Done",
      immediate: finished,
      staged: original,
      pending: finished,
      title: "Both edits are ready",
      reason:
        "Both edits are in pending. Run the second loop to copy them into the map.",
    },
    Done: {
      ...outcome,
      title: complete
        ? "Both maps show 1 pm at the pier"
        : "Missing block for B",
      reason: complete
        ? "Both blocks decoded. The second loop applied the two pending edits to the map."
        : "Writing A immediately pairs the new time with the old place. The staged version drops the pending edit and keeps both originals.",
    },
  } as const;

  return frames[step];
}

function MapRow({ label, values }: { label: string; values: Partial<Values> }) {
  return (
    <tr>
      <th scope="row">
        {label === "pending" ? (
          <samp>
            <CornerDownRight size={15} aria-hidden="true" />
            pending
          </samp>
        ) : (
          label
        )}
      </th>
      {Arr.map(posts, (key) => (
        <td key={key}>
          <samp
            key={values[key]}
            data-updated={
              values[key] !== undefined && values[key] !== original[key]
            }
          >
            {values[key] ?? <span aria-label="Empty">—</span>}
          </samp>
        </td>
      ))}
    </tr>
  );
}

function Board({
  edits,
  step,
  frame,
}: {
  edits: Edits;
  step: Step;
  frame: ReturnType<typeof compare>;
}) {
  return (
    <div className="ds-experiment-board commit-board">
      <table aria-label="Post values after each write strategy">
        <thead>
          <tr>
            <th scope="col">One commit</th>
            {Arr.map(posts, (key) => (
              <th
                scope="col"
                key={key}
                data-active={step === key}
                data-missing={edits[key] === undefined}
              >
                <div className="marble-slot">
                  <b>{key}</b>
                  <span>
                    {original[key]} <ArrowRight size={14} aria-label="to" />{" "}
                    {edits[key] ?? "?"}
                  </span>
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <MapRow label="Write now" values={frame.immediate} />
          <MapRow label="Stage first" values={frame.staged} />
          <MapRow label="pending" values={frame.pending} />
        </tbody>
      </table>
    </div>
  );
}

function Comparison() {
  const [availability, setAvailability] = useState<Availability>("Missing");
  const [step, setStep] = useState<Step>("Preview");
  const result = useAtomValue(replay(availability));

  const loading = AsyncResult.isInitial(result);
  const edits = AsyncResult.isSuccess(result) ? result.value : undefined;
  const frame = edits && compare(step, edits);

  return (
    <Card
      render={<section />}
      aria-label="Apply two post edits"
      className="ds-experiment gap-0 py-0 text-base"
    >
      <div className="ds-experiment-controls commit-controls">
        <Button
          disabled={!frame}
          focusableWhenDisabled
          onClick={() => {
            if (frame) setStep(frame.next);
          }}
        >
          <StepForward size={17} aria-hidden="true" />
          {frame?.action ?? "Step through"}
        </Button>
        <ExperimentOptions
          label="Block B"
          options={options}
          value={availability}
          onSelect={(value) => {
            setAvailability(value);
            setStep("Preview");
          }}
        />
        <ExperimentReset
          label="Reset commit"
          onClick={() => {
            setAvailability("Missing");
            setStep("Preview");
          }}
        />
      </div>
      {loading && (
        <div className="ds-experiment-board commit-board" aria-busy="true">
          <Skeleton className="h-60" />
        </div>
      )}
      {edits && frame && <Board edits={edits} step={step} frame={frame} />}
      <ExperimentResult>
        <strong>
          {frame?.title ??
            (loading
              ? "Reading the sample archive…"
              : "Couldn’t read the sample archive.")}
        </strong>
        {frame && <p>{frame.reason}</p>}
      </ExperimentResult>
    </Card>
  );
}

export function CommitReplay() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  if (!ready) return null;

  return (
    <>
      <p>
        Bob edits two posts in one sample commit. Select{" "}
        <strong>Step through</strong> to see what happens when the second block
        is missing. Then switch block B to <strong>Present</strong> and try
        again.
      </p>
      <Comparison />
    </>
  );
}
