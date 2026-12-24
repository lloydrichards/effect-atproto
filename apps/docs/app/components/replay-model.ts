// Match public/examples/replay.mjs in changes and resume modes. A fixture stands for
// the whole commit, including the fields the diagram doesn't display.
export const events = [
  {
    seq: 1,
    author: "Alice",
    label: "Alice",
    text: "null",
    value: "null",
    note: "Alice’s post advances the checkpoint without changing Bob’s post.",
  },
  {
    seq: 2,
    author: "Bob",
    label: "“noon”",
    text: '"See you at noon"',
    value: "noon",
    note: "Bob posts “See you at noon”. The consumer saves the text with checkpoint 2.",
  },
  {
    seq: 3,
    author: "Bob",
    label: "“one”",
    text: '"See you at one"',
    value: "one",
    note: "Bob changes the meeting time. The consumer saves the edit with checkpoint 3.",
  },
  {
    seq: 4,
    author: "Bob",
    label: "Clear",
    text: '""',
    value: '""',
    note: "Bob clears the text. The post still exists, so the consumer saves an empty string.",
  },
  {
    seq: 5,
    author: "Bob",
    label: "Delete",
    text: "null",
    value: "null",
    note: "Bob deletes the post. The consumer saves null with checkpoint 5.",
  },
] as const;

export type Checkpoint = (typeof events)[number];

export const modes = ["Normal", "Change 3", "Drop 4"] as const;

export type Mode = (typeof modes)[number];

export function available(mode: Mode, cursor: number) {
  return (
    mode === "Normal" || (mode === "Change 3" ? cursor === 3 : cursor <= 4)
  );
}

export type Step = {
  seq: number;
  saved: Checkpoint;
  outcome: "Skip" | "Stop" | "Write";
  rule: string;
  detail: string;
};

// The first delivery must match the saved commit. A missing event never
// gets a playback step. Only a later delivery can expose the gap.
export function replay(start: Checkpoint, mode: Mode): [Step, ...Array<Step>] {
  const { seq } = start;

  if (mode === "Change 3") {
    return [
      {
        seq,
        saved: start,
        outcome: "Stop",
        rule: "The hashes differ",
        detail:
          "Event 3 now says “two” instead of “one”. The hash differs, so the saved post stays unchanged.",
      },
    ];
  }

  if (mode === "Drop 4" && seq === 4) {
    return [
      {
        seq: 5,
        saved: start,
        outcome: "Stop",
        rule: "Missing repeat",
        detail:
          "The server sent 5 without repeating 4. The consumer couldn’t check the saved hash.",
      },
    ];
  }

  const steps: [Step, ...Array<Step>] = [
    {
      seq,
      saved: start,
      outcome: "Skip",
      rule: "The hashes match",
      detail: `Event ${seq} matches the saved event. The consumer skips the duplicate without writing.`,
    },
  ];

  let saved = start;

  for (const event of events) {
    if (event.seq <= seq || (mode === "Drop 4" && event.seq === 4)) continue;

    if (event.seq !== saved.seq + 1) {
      steps.push({
        seq: event.seq,
        saved,
        outcome: "Stop",
        rule: "Unexpected sequence",
        detail:
          "The consumer expected 4 and received 5. It stops before deleting Bob’s post.",
      });
      break;
    }

    saved = event;
    steps.push({
      seq: event.seq,
      saved,
      outcome: "Write",
      rule: "Next in sequence",
      detail: event.note,
    });
  }

  return steps;
}

export function hint(cursor: number, mode: Mode) {
  if (mode === "Change 3")
    return "Choose Normal to restore the original edit and compare the writes.";

  if (mode === "Drop 4" && cursor === 4)
    return "Choose Normal to restore event 4. What does the consumer check before saving 5?";

  if (mode === "Drop 4" && cursor === 3)
    return "Move the ring to 4. Can the consumer accept 5 without seeing 4 again?";

  if (cursor === 1)
    return "Alice’s event sets the checkpoint. Only Bob’s events change the saved post.";

  if (cursor === 3) return "Try Drop 4. Why does the consumer stop at event 5?";

  return "Move the ring to 3 to test what happens when a repeated edit changes.";
}
