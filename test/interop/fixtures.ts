import { BunFileSystem, BunRuntime, BunStdio } from "@effect/platform-bun";
import {
  Array as Arr,
  Cause,
  Console,
  Data,
  Effect,
  FileSystem,
  Record as Rec,
  Schema,
  Stdio,
  String as Text,
} from "effect";
import { Lexicon, Syntax } from "../../packages/core/src/index.js";
import baseline from "./baseline.json" with { type: "json" };

const referenceRoot = ".references/atproto-interop-tests";

const formats = {
  atidentifier: Syntax.AtIdentifier,
  aturi: Syntax.AtUri,
  cid: Syntax.Cid,
  datetime: Syntax.Datetime,
  did: Syntax.Did,
  handle: Syntax.Handle,
  language: Syntax.Language,
  nsid: Syntax.Nsid,
  recordkey: Syntax.RecordKey,
  tid: Syntax.Tid,
  uri: Syntax.Uri,
};

const kinds = ["valid", "invalid"] as const;

const read = (path: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(path));

const decodeSyntax = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Record(
      Schema.Literals(kinds),
      Schema.Record(
        Schema.Literals(Rec.keys(formats)),
        Schema.Array(Schema.String),
      ),
    ),
  ),
);

const decodeData = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ note: Schema.String, json: Schema.Json })),
  ),
);

const referenceSyntax = Effect.forEach(kinds, (kind) =>
  Effect.forEach(Rec.keys(formats), (format) =>
    read(`${referenceRoot}/syntax/${format}_syntax_${kind}.txt`).pipe(
      // Whitespace is significant in invalid syntax examples.
      Effect.map(
        (source) =>
          [
            format,
            Arr.filter(
              Text.split(source, /\r?\n/),
              (value) => value.length > 0 && !Text.startsWith(value, "#"),
            ),
          ] as const,
      ),
    ),
  ).pipe(Effect.map((rows) => [kind, Rec.fromEntries(rows)] as const)),
).pipe(Effect.map(Rec.fromEntries));

const checkFixtures = Effect.fnUntraced(function* (reference: boolean) {
  const samples = yield* reference
    ? referenceSyntax
    : read("test/interop/syntax.json").pipe(Effect.flatMap(decodeSyntax));

  const data = reference
    ? `${referenceRoot}/data-model`
    : "packages/core/test/fixtures";

  const mismatches: Array<Schema.Json> = [];
  let syntax = 0;
  let objects = 0;

  yield* Effect.forEach(
    kinds,
    (kind) =>
      Effect.gen(function* () {
        const expected = kind === "valid";

        for (const [format, schema] of Rec.toEntries(formats)) {
          const check = Schema.is(schema);
          const values = samples[kind][format];
          syntax += values.length;

          for (const value of Arr.filter(
            values,
            (item) => check(item) !== expected,
          )) {
            mismatches.push({ format, kind, value });
          }
        }

        const cases = yield* read(`${data}/data-model-${kind}.json`).pipe(
          Effect.flatMap(decodeData),
        );

        for (const { json, note } of cases) {
          objects++;

          if (Schema.is(Lexicon.JsonObject)(json) !== expected)
            mismatches.push({ format: "JsonObject", kind, note });
        }
      }),
    { discard: true },
  );

  return {
    syntax,
    objects,
    mismatches,
    unexpected: Arr.difference(mismatches, baseline),
    disappeared: Arr.difference(baseline, mismatches),
  };
});

const formatJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Json, { space: 2 }),
);

class UnexpectedDifferences extends Data.TaggedError("UnexpectedDifferences") {}

function* reportDifferences({
  unexpected,
  disappeared,
}: Effect.Success<ReturnType<typeof checkFixtures>>) {
  if (disappeared.length)
    yield* Console.warn(
      "Interop differences disappeared. Review test/interop/baseline.json.",
      yield* formatJson(disappeared),
    );

  if (unexpected.length) {
    yield* Console.error(
      "Unexpected interop differences",
      yield* formatJson(unexpected),
    );

    yield* new UnexpectedDifferences();
  }
}

if (import.meta.main) {
  const fixtureCommand = Effect.gen(function* () {
    const args = yield* (yield* Stdio.Stdio).args;

    if (args.includes("--export-syntax")) {
      yield* Console.log(yield* formatJson(yield* referenceSyntax));

      return;
    }

    const report = yield* checkFixtures(args.includes("--reference"));

    yield* Console.log(
      `Checked ${report.syntax} syntax cases and ${report.objects} JSON objects. ${report.mismatches.length} differences, ${report.unexpected.length} new, ${report.disappeared.length} disappeared.`,
    );
    yield* reportDifferences(report);
  });

  // Reserve stdout for the JSON export, including when the checkout is missing.
  BunRuntime.runMain(
    fixtureCommand.pipe(
      Effect.tapCause((cause) => Console.error(Cause.pretty(cause))),
      Effect.provide([BunFileSystem.layer, BunStdio.layer]),
    ),
    { disableErrorReporting: true },
  );
}
