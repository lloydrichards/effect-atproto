// Run from the workspace root with the reference checkouts in AGENTS.md.
// This offline probe never writes generated code or changes the local Lexicons.
import {
  Array as Arr,
  Console,
  Effect,
  Record as Rec,
  Result,
  Schema,
  String as Text,
} from "effect";
import { isDeepStrictEqual } from "node:util";
import { generate } from "../packages/atproto/scripts/lexicon/Generate.ts";
import {
  Identity,
  LexiconJson,
  Syntax,
  Tid,
} from "../packages/atproto/src/index.js";

const json = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
const withoutDescriptions = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Json, {
    // A field named "description" can itself have a schema.
    reviver: (key, value) =>
      key === "description" && typeof value === "string" ? undefined : value,
  }),
);
const read = (path, format = "json") =>
  Effect.tryPromise({
    try: () => Bun.file(path)[format](),
    catch: (cause) => ({ path, cause }),
  });

function* documents(directory) {
  const files = new Bun.Glob("**/*.json").scanSync({
    cwd: directory,
    absolute: true,
  });
  const docs = new Map();
  for (const file of files) {
    const doc = yield* read(file);
    if (docs.has(doc.id))
      return yield* Effect.fail(`Duplicate Lexicon ${doc.id}`);
    docs.set(doc.id, doc);
  }
  if (!docs.size) return yield* Effect.fail(`No Lexicons in ${directory}`);
  return docs;
}

// Include only reachable definitions so an unsupported main in a referenced
// document cannot fail a different endpoint. Mark each definition before descent.
function* sources(docs, id) {
  const selected = new Map();

  function include(nsid, field = "main") {
    const doc = docs.get(nsid);
    const def = doc?.defs[field];
    if (!def) throw new Error(`Missing ${nsid}#${field}`);
    if (!selected.has(nsid)) selected.set(nsid, { ...doc, defs: {} });
    const { defs } = selected.get(nsid);
    if (Rec.has(defs, field)) return;
    defs[field] = def;
    visit(nsid, def);
  }

  function visit(nsid, node) {
    if (node === null || typeof node !== "object") return;
    const refs = node.type === "ref" ? [node.ref] : [];
    if (node.type === "union") refs.push(...node.refs);
    for (const ref of refs) {
      const [target, field] = ref.split("#");
      include(target || nsid, field);
    }
    for (const child of Rec.values(node)) visit(nsid, child);
  }

  include(id);
  const inputs = [];
  for (const [name, doc] of selected)
    inputs.push({ name, contents: yield* json(doc) });
  return inputs;
}

function* inspectCatalog(docs, namespace, records = false) {
  const kinds = new Set(
    records ? ["record"] : ["query", "procedure", "subscription"],
  );
  const failures = {};
  const emitted = [];
  for (const id of Arr.sort(Arr.fromIterable(docs.keys()), Text.Order)) {
    if (!Text.startsWith(id, namespace + ".")) continue;
    if (!kinds.has(docs.get(id).defs.main?.type)) continue;
    const result = yield* Effect.result(generate(yield* sources(docs, id)));
    if (Result.isSuccess(result)) emitted.push(id);
    else
      failures[id] = `${result.failure.location} — ${result.failure.message}`;
  }
  return {
    total: emitted.length + Rec.keys(failures).length,
    generated: emitted.length,
    emitted,
    failures,
  };
}

const fixtures = Effect.gen(function* () {
  const root = ".references/atproto-interop-tests";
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
  const mismatches = [];
  let syntax = 0;
  let objects = 0;
  for (const kind of ["valid", "invalid"]) {
    const expected = kind === "valid";
    for (const [format, schema] of Rec.toEntries(formats)) {
      const check = Schema.is(schema);
      const path = `${root}/syntax/${format}_syntax_${kind}.txt`;
      const source = yield* read(path, "text");
      const values = Arr.filter(
        Text.split(source, /\r?\n/),
        (value) => value && !Text.startsWith(value, "#"),
      );
      syntax += values.length;
      for (const value of Arr.filter(
        values,
        (value) => check(value) !== expected,
      )) {
        mismatches.push({ format, kind, value });
      }
    }
    const cases = yield* read(`${root}/data-model/data-model-${kind}.json`);
    for (const { json, note } of cases) {
      objects++;
      if (Schema.is(LexiconJson.JsonObject)(json) !== expected)
        mismatches.push({ format: "JsonObject", kind, note });
    }
  }
  return { syntax, objects, mismatches };
});

await Effect.runPromise(
  Effect.gen(function* () {
    const protocol = yield* documents(".references/atproto/lexicons");
    const bluesky = yield* documents(".references/bsky/lexicons");
    const bundled = yield* documents("packages/atproto/lexicons");
    const docs = new Map([...protocol, ...bluesky]);
    const drift = [];
    for (const [id, doc] of bundled) {
      if (
        !docs.has(id) ||
        !isDeepStrictEqual(
          yield* withoutDescriptions(yield* json(doc)),
          yield* withoutDescriptions(yield* json(docs.get(id))),
        )
      )
        drift.push(id);
    }
    const report = {
      bundled: bundled.size,
      drift,
      protocol: yield* inspectCatalog(docs, "com.atproto"),
      bluesky: yield* inspectCatalog(docs, "app.bsky"),
      records: {
        protocol: yield* inspectCatalog(docs, "com.atproto", true),
        bluesky: yield* inspectCatalog(docs, "app.bsky", true),
      },
      fixtures: yield* fixtures,
    };
    const format = Schema.encodeEffect(
      Schema.fromJsonString(Schema.Json, { space: 2 }),
    );
    yield* Console.log(yield* format(report));
  }),
);
