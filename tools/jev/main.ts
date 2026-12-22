import { BunRuntime, BunServices } from "@effect/platform-bun";
import {
  Array as Arr,
  Console,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Stream,
  String as Text,
} from "effect";
import { Command, Flag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  parseDiff,
  type ChangedLines,
} from "../oxlint/anti-slop/modes/changed.ts";
import {
  eligible,
  openAi,
  questions,
  reviewAll,
  ReviewFailure,
  type Review,
} from "./Review.ts";
import {
  accuracy,
  benchmark,
  calibration,
  type Labeled,
} from "./Calibration.ts";
import { fowler, source, tests } from "./Rules.ts";

const git = Effect.fn("Jev.git")(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const child = yield* spawner.spawn(
    ChildProcess.make("git", args, {
      stderr: "inherit",
      forceKillAfter: "3 seconds",
    }),
  );

  const output = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString);

  if ((yield* child.exitCode) !== 0)
    return yield* new ReviewFailure({
      message: "Git could not select the review inputs.",
    });

  return output;
}, Effect.scoped);

const changed = Effect.fn("Jev.changed")(function* (base: string) {
  const ref = yield* git(["merge-base", "--", base, "HEAD"]);

  const diff = yield* git([
    "-c",
    "core.quotePath=false",
    "diff",
    "-U0",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    Text.trim(ref),
    "--",
    "apps",
    "packages",
    "infra",
    "test",
  ]);

  return Arr.filter(
    Arr.fromIterable(parseDiff(diff)),
    ([path, lines]) => eligible(path) && lines.size > 0,
  );
});

const single = Effect.fn("Jev.single")(function* (path: string) {
  const files = yield* git([
    "--literal-pathspecs",
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    path,
  ]);

  if (!eligible(path) || files !== path + "\0")
    return yield* new ReviewFailure({
      message:
        "Choose one non-ignored repository-relative TypeScript source or test file.",
    });

  return [path, "all"] as const;
});

const wholeFiles = Effect.fn("Jev.wholeFiles")(function* (
  file: ReadonlyArray<string>,
) {
  const paths = Arr.dedupe(file);

  if (paths.length > 10)
    return yield* new ReviewFailure({
      message: "Choose at most ten distinct files.",
    });

  return yield* Effect.forEach(paths, single);
});

const planReview = Effect.fn("Jev.planReview")(function* (
  [path, lines]: readonly [string, ChangedLines],
  rule: Option.Option<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const root = yield* fs.realPath(".");
  const actual = yield* fs.realPath(path);

  if (
    actual !== paths.join(root, path) ||
    (yield* fs.stat(path)).type !== "File"
  )
    return yield* new ReviewFailure({
      message: "Expected a regular file without symlinks: " + path,
    });

  const text = yield* fs.readFileString(path);
  const batch = questions(path, text, lines, rule);

  if (batch.length > 0 && (text.length > 64000 || batch.length > 400))
    return yield* new ReviewFailure({
      message:
        path + " exceeds 64,000 characters or 400 questions. No requests sent.",
    });

  return { path, text, questions: batch };
});

const send = Effect.fn("Jev.send")(function* (
  files: ReadonlyArray<Review | (Review & Labeled)>,
  json: boolean,
) {
  const audit = yield* reviewAll(files);

  const samples = Arr.filter(files, (item) => "targets" in item);
  const metrics = samples.length ? accuracy(samples, audit.reports) : undefined;

  const mismatches = Arr.dedupe(
    Arr.map(metrics?.mismatches ?? [], (item) => item.path),
  );

  if (json) {
    const output = yield* Schema.encodeEffect(
      Schema.fromJsonString(Schema.Unknown),
    )({ ...audit, metrics, mismatches });

    yield* Console.log(output);
  } else {
    const lines = Arr.flatMap(audit.reports, (report) => [
      ...Arr.map(
        report.findings,
        (item) =>
          `${report.path}:${item.scope} ${item.severity} ${item.rule} (${item.probability}) ${item.message}`,
      ),
      ...Arr.map(
        report.unanswered,
        (item) =>
          `${report.path}:${item.scope} unanswered ${item.rule} (${item.reason})`,
      ),
      `${report.path}: ${report.scores.length - report.unanswered.length}/${report.scores.length} answered · ${report.inputTokens ?? "?"} input tokens · ${report.usage ? "$" + report.usage.usd.toFixed(6) : "cost unknown"}`,
    ]);

    yield* Console.log(Arr.join([...lines, ...audit.failures], "\n"));

    yield* Console.log(
      `Files: ${files.length} · Incomplete: ${audit.incomplete} · Estimated USD: ${audit.estimatedUsd.toFixed(6)} (${audit.unpriced} unpriced)`,
    );
  }

  if (metrics && !json)
    yield* Console.log(
      `Labeled targets: ${metrics.tp} TP, ${metrics.tn} TN, ${metrics.fp} FP, ${metrics.fn} FN, ${metrics.unanswered} unanswered`,
    );

  if (mismatches.length)
    return yield* new ReviewFailure({
      message:
        "Unexpected calibration results for " + Arr.join(mismatches, ", "),
    });

  if (audit.incomplete || (!metrics && audit.errors))
    return yield* new ReviewFailure({
      message: audit.incomplete
        ? "JEV review incomplete."
        : "Review the Effect findings above.",
    });

  return yield* Effect.void;
});

const runExamples = Effect.fn("Jev.runExamples")(function* (
  batch: Option.Option<string>,
  live: boolean,
  json: boolean,
) {
  const examples = Option.isSome(batch)
    ? benchmark(Number(batch.value))
    : calibration;

  if (!live)
    return yield* Console.log(
      `Preview only. Add --send to review ${examples.length} synthetic examples.`,
    );

  return yield* send(examples, json);
});

const command = Command.make(
  "lint:jev",
  {
    batch: Flag.Literals("benchmark", ["1", "2", "3", "4", "5", "6"]).pipe(
      Flag.withDescription(
        "Run one batch of five labeled pairs with all applicable questions.",
      ),
      Flag.optional,
    ),
    calibrate: Flag.Boolean("calibrate").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Check ten labeled synthetic examples in isolation.",
      ),
    ),
    base: Flag.String("base").pipe(
      Flag.withDescription(
        "Git ref to compare with the working tree (default HEAD).",
      ),
      Flag.optional,
    ),
    file: Flag.String("file").pipe(
      Flag.withDescription(
        "Review whole files, including untracked files. Select up to ten distinct paths.",
      ),
      Flag.atLeast(0),
    ),
    json: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Print live results and usage as JSON."),
    ),
    rule: Flag.Literals(
      "rule",
      Arr.map([...source, ...tests, ...fowler], (rule) => rule.id),
    ).pipe(
      Flag.withDescription("Limit review to a single rule ID."),
      Flag.optional,
    ),
    send: Flag.Boolean("send").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Send the selected source to OpenAI. Paid API requests.",
      ),
    ),
  },
  Effect.fnUntraced(function* ({
    base,
    file,
    rule,
    json,
    calibrate,
    batch,
    send: live,
  }) {
    if (calibrate || Option.isSome(batch)) {
      if (
        (calibrate && Option.isSome(batch)) ||
        file.length ||
        Option.isSome(base) ||
        Option.isSome(rule)
      )
        return yield* new ReviewFailure({
          message:
            "Choose either --calibrate or --benchmark without a file, base or rule.",
        });

      return yield* runExamples(batch, live, json);
    }

    if (file.length && Option.isSome(base))
      return yield* new ReviewFailure({
        message: "Use either --file or --base.",
      });

    const targets = file.length
      ? yield* wholeFiles(file)
      : yield* changed(Option.getOrElse(base, () => "HEAD"));

    const plans = yield* Effect.forEach(targets, (target) =>
      planReview(target, rule),
    );

    const files = Arr.filter(plans, (item) => item.questions.length > 0);

    if (!live || !json)
      yield* Effect.forEach(
        files,
        (item) =>
          Console.log(
            `${item.path}: ${item.questions.length} question${item.questions.length === 1 ? "" : "s"}`,
          ),
        { discard: true },
      );

    if (!files.length && !(live && json))
      return yield* Console.log(
        "No matching JEV questions. Check the rule and file selection.",
      );

    const total = Arr.reduce(
      files,
      0,
      (sum, item) => sum + item.questions.length,
    );

    if (!live || !json)
      yield* Console.log(
        `OpenAI requests: ${files.length} · Questions: ${total}`,
      );

    if (!live)
      return yield* Console.log(
        files.length > 10
          ? "Preview only. Over the 10-file limit. Narrow the selection with --file or --rule."
          : "Preview only. Add --send to call OpenAI.",
      );

    if (files.length > 10)
      return yield* new ReviewFailure({
        message:
          "More than 10 files selected. Use --file to limit paid requests.",
      });

    return yield* send(files, json);
  }),
);

BunRuntime.runMain(
  command.pipe(
    Command.provide(({ send: live }) =>
      openAi(live).pipe(Layer.provide(FetchHttpClient.layer)),
    ),
    Command.run({ version: "1.0.0" }),
    Effect.provide(BunServices.layer),
  ),
);
