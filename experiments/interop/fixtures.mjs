// The release check uses the pinned fixtures. The catalog probe uses the
// reference checkout so that upstream changes surface before a refresh.
import {
  Array as Arr,
  Console,
  Effect,
  Record as Rec,
  Schema,
  String as Text,
} from "effect";
import {
  Identity,
  LexiconJson,
  Syntax,
  Tid,
} from "../../packages/atproto/src/index.js";
import baseline from "./baseline.json" with { type: "json" };

const referenceRoot = ".references/atproto-interop-tests";
const formats = {
  atidentifier: Syntax.AtIdentifier,
  aturi: Syntax.AtUri,
  cid: Syntax.Cid,
  datetime: Syntax.Datetime,
  did: Identity.Did,
  handle: Identity.Handle,
  nsid: Syntax.Nsid,
  recordkey: Syntax.RecordKey,
  tid: Tid.Tid,
};
const kinds = ["valid", "invalid"];

const read = (path, format) =>
  Effect.tryPromise({
    try: () => Bun.file(path)[format](),
    catch: (cause) => ({ path, cause }),
  });

const referenceSyntax = Effect.gen(function* () {
  const samples = {};
  for (const kind of kinds) {
    samples[kind] = {};
    for (const format of Rec.keys(formats)) {
      const source = yield* read(
        `${referenceRoot}/syntax/${format}_syntax_${kind}.txt`,
        "text",
      );
      // Whitespace is significant in invalid syntax examples.
      samples[kind][format] = Arr.filter(
        Text.split(source, /\r?\n/),
        (value) => value && !Text.startsWith(value, "#"),
      );
    }
  }
  return samples;
});

export const checkFixtures = Effect.fnUntraced(function* ({
  reference = false,
} = {}) {
  const samples = yield* reference
    ? referenceSyntax
    : read("experiments/interop/syntax.json", "json");
  const data = reference
    ? `${referenceRoot}/data-model`
    : "packages/atproto/test/fixtures";
  const mismatches = [];
  let syntax = 0;
  let objects = 0;
  for (const kind of kinds) {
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
    const cases = yield* read(`${data}/data-model-${kind}.json`, "json");
    for (const { json, note } of cases) {
      objects++;
      if (Schema.is(LexiconJson.JsonObject)(json) !== expected)
        mismatches.push({ format: "JsonObject", kind, note });
    }
  }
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

export function* reportDifferences({ unexpected, disappeared }) {
  if (disappeared.length)
    yield* Console.warn(
      "Interop differences disappeared. Review experiments/interop/baseline.json.",
      yield* formatJson(disappeared),
    );
  if (unexpected.length) {
    yield* Console.error(
      "Unexpected interop differences",
      yield* formatJson(unexpected),
    );
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  await Effect.runPromise(
    Effect.gen(function* () {
      if (Bun.argv.includes("--export-syntax")) {
        yield* Console.log(yield* formatJson(yield* referenceSyntax));
        return;
      }
      const report = yield* checkFixtures();
      yield* Console.log(
        `Checked ${report.syntax} syntax cases and ${report.objects} JSON objects. ${report.mismatches.length} differences, ${report.unexpected.length} new, ${report.disappeared.length} disappeared.`,
      );
      yield* reportDifferences(report);
    }),
  );
}
