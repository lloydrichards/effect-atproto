import { Effect, FileSystem, Path, pipe, Schema } from "effect";
import { expect, it } from "vitest";
import {
  Document,
  DocumentFromJsonString,
  generate,
  GenerationError,
  readDirectory,
  readSource,
} from "../src/LexiconGenerator.js";

const source = (id: string, defs: string) => ({
  name: id + ".json",
  contents: `{"lexicon":1,"id":"${id}","defs":${defs}}`,
});

const operation = (body: string) =>
  source(
    "com.example.query",
    `{"main":{"type":"query","output":{"encoding":"application/json","schema":${body}}}}`,
  );

it("combines decoded documents and named sources without file system services", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const query = operation('{"type":"ref","ref":"com.example.object"}');

      const model = yield* Document.pipe(Schema.decodeEffect)({
        lexicon: 1,
        id: "com.example.object",
        defs: { main: { type: "object", properties: {} } },
      });

      const text = yield* Schema.encodeEffect(DocumentFromJsonString)(model);
      const decoded = yield* Schema.decodeEffect(DocumentFromJsonString)(text);

      expect(decoded).toEqual(model);
      expect(yield* pipe([query, decoded], generate)).toBe(
        yield* generate([query, { name: "model.json", contents: text }]),
      );
    }),
  ));

it("rejects an invalid definition name alongside a valid main definition", () => {
  const input = source(
    "com.example.query",
    '{"main":{"type":"query"},"bad-name":{"type":"string"}}',
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Schema.decodeEffect(DocumentFromJsonString)(input.contents),
      );

      expect(error.message).toContain("bad-name");
    }),
  );
});

it("reads named sources in path order and pipes the directory into generation", () => {
  const query = operation('{"type":"ref","ref":"com.example.object"}');

  const model = source(
    "com.example.object",
    '{"main":{"type":"object","properties":{}}}',
  );

  const files = FileSystem.layerNoop({
    glob: () => Effect.succeed(["query.json", "nested/model.json"]),
    readFileString: (path) =>
      Effect.succeed(
        path === "input/query.json" ? query.contents : model.contents,
      ),
  });

  return Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* readDirectory("input")).toEqual([
        { name: "input/nested/model.json", contents: model.contents },
        { name: "input/query.json", contents: query.contents },
      ]);

      const result = yield* readDirectory("input").pipe(
        Effect.flatMap(generate),
      );

      expect(result).toBe(yield* generate([model, query]));
    }).pipe(Effect.provide([files, Path.layer])),
  );
});

it("preserves platform errors when reading a missing source", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(readSource("absent.json"));

      expect(error._tag).toBe("PlatformError");
      expect(error.reason._tag).toBe("NotFound");
    }).pipe(Effect.provide(FileSystem.layerNoop({}))),
  ));

it("lets callers recover a missing reference by its tag", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const result = yield* generate([
        operation('{"type":"ref","ref":"#missing"}'),
      ]).pipe(
        Effect.catchReason(
          "LexiconGenerationError",
          "UnresolvedReference",
          (reason) => Effect.succeed(reason.ref),
        ),
      );

      expect(result).toBe("#missing");
    }),
  ));

it("checks definitions at generation time and preserves schema failures", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const document = yield* Schema.decodeEffect(Document)({
        lexicon: 1,
        id: "com.example.query",
        defs: { main: { type: "query", parameters: 1 } },
      });

      const error = yield* Effect.flip(generate([document]));

      expect(error.location).toBe("com.example.query#main");
      expect(error.reason._tag).toBe("InvalidDefinition");

      expect(error.reason).toHaveProperty(
        "cause",
        expect.any(Schema.SchemaError),
      );
    }),
  ));

it("identifies the first malformed source before trying to resolve references", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        generate([
          operation('{"type":"ref","ref":"com.example.missing"}'),
          { name: "broken.json", contents: "{" },
          { name: "later.json", contents: "null" },
        ]),
      );

      expect(error).toBeInstanceOf(GenerationError);
      expect(error._tag).toBe("LexiconGenerationError");
      expect(error.location).toBe("broken.json");
      expect(error.reason._tag).toBe("InvalidDocument");

      expect(error.reason).toHaveProperty(
        "cause",
        expect.any(Schema.SchemaError),
      );
    }),
  ));

it("rejects duplicate IDs even when their file names differ", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const first = operation('{"type":"object","properties":{}}');

      const error = yield* Effect.flip(
        generate([first, { ...first, name: "copy.json" }]),
      );

      expect(error.location).toBe("copy.json");
      expect(error.reason).toEqual({
        _tag: "DuplicateDocument",
        id: "com.example.query",
      });
    }),
  ));

// packages/effect-atproto/scripts/check-package.sh compiles and runs the successful examples from
// test/fixtures/lexicons. Keep diagnostics and stable generation order here.
it("generates the same module regardless of input order", () => {
  const query = operation('{"type":"ref","ref":"com.example.object"}');

  const referenced = source(
    "com.example.object",
    '{"main":{"type":"object","properties":{}}}',
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* generate([query, referenced]);
      const second = yield* generate([referenced, query]);

      expect(first).toBe(second);
    }),
  );
});

it.each([
  ['["#missing"]', "Unresolved reference"],
  ['["com.example.other#info"]', "must name a fragment in this Lexicon"],
  ['["#info", "com.example.stream#info"]', "Duplicate message tag"],
])("diagnoses invalid subscription references %s", (refs, message) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        generate([
          source(
            "com.example.stream",
            `{
              "main":{"type":"subscription","message":{"schema":{"type":"union","refs":${refs}}}},
              "info":{"type":"object","properties":{}}
            }`,
          ),
        ]),
      );

      expect(error.location).toBe("com.example.stream#main.message");
      expect(error.message).toContain(message);
    }),
  ),
);

it.each([
  ['{"type":"ref","ref":"#missing"}', "Unresolved reference"],
  [
    '{"type":"array","items":{"type":"boolean"}}',
    "A JSON body must use an object",
  ],
  [
    '{"type":"object","required":["other"],"properties":{}}',
    "Presence rule names undeclared field",
  ],
])(
  "diagnoses unsupported or invalid output %s at the endpoint",
  (body, message) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const error = yield* Effect.flip(generate([operation(body)]));

        expect(error.location).toBe("com.example.query#main.output");
        expect(error.message).toContain(message);
      }),
    ),
);

it("rejects a query default that violates the generated bounds", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        generate([
          source(
            "com.example.query",
            `{"main":{
          "type":"query","parameters":{"type":"params","properties":{
            "limit":{"type":"integer","maximum":10,"default":50}
          }}
        }}`,
          ),
        ]),
      );

      expect(error.location).toBe("com.example.query#main.parameters.limit");
      expect(error.reason._tag).toBe("UnsupportedDefinition");
      expect(error.message).toContain("default does not satisfy its schema");
    }),
  ));

it.each([
  ['{"type":"union","closed":true,"refs":[]}', "closed union"],
  [
    '{"type":"union","refs":["#image","com.example.read#image"]}',
    "Duplicate union tag",
  ],
  ['{"type":"union","refs":["#absent"]}', "Unresolved reference"],
])("diagnoses malformed nested unions at their field %s", (union, message) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        generate([
          source(
            "com.example.read",
            `{
      "main":{"type":"query","output":{"encoding":"application/json","schema":{
        "type":"object","properties":{"embed":${union}}
      }}},
      "image":{"type":"object","properties":{}}
    }`,
          ),
        ]),
      );

      expect(error.location).toBe("com.example.read#main.output.embed");
      expect(error.message).toContain(message);
    }),
  ),
);
