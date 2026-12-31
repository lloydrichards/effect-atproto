import { Array as Arr, Effect, Record as Rec, Schema } from "effect";
import { expect, it } from "vitest";
import {
  Document,
  DocumentFromJsonString,
  generate,
} from "../src/LexiconGenerator.js";
import { check } from "./support/properties.js";

const source = (id: string, defs: string) => ({
  name: id + ".json",
  contents: `{"lexicon":1,"id":"${id}","defs":${defs}}`,
});

const operation = (body: string) =>
  source(
    "com.example.query",
    `{"main":{"type":"query","output":{"encoding":"application/json","schema":${body}}}}`,
  );

it("generates the same module from reordered sources and decoded documents", () =>
  check(
    Schema.Array(Schema.Literals(["boolean", "integer", "string"])).check(
      Schema.isMaxLength(6),
    ),
    (types) =>
      Effect.gen(function* () {
        const query = operation('{"type":"ref","ref":"com.example.object"}');

        const properties = Rec.fromEntries(
          Arr.map(types, (type, i) => ["field" + i, { type }] as const),
        );

        const model = yield* Schema.decodeEffect(Document)({
          lexicon: 1,
          id: "com.example.object",
          defs: { main: { type: "object", properties } },
        });

        const contents = yield* Schema.encodeEffect(DocumentFromJsonString)(
          model,
        );

        const fromFiles = yield* generate([
          query,
          { name: "model.json", contents },
        ]);

        return fromFiles === (yield* generate([model, query]));
      }),
  ).pipe(Effect.runPromise));

it("rejects an invalid definition name alongside a valid main definition", () => {
  const input = source(
    "com.example.query",
    '{"main":{"type":"query"},"bad-name":{"type":"string"}}',
  );

  expect(Schema.decodeResult(DocumentFromJsonString)(input.contents)._tag).toBe(
    "Failure",
  );
});

it("lets callers recover a missing reference by its tag", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const result = yield* generate([
        operation('{"type":"ref","ref":"#missing"}'),
      ]).pipe(
        Effect.catchReason(
          "LexiconGenerationError",
          "UnresolvedReference",
          (reason, error) =>
            Effect.succeed({ ref: reason.ref, location: error.location }),
        ),
      );

      expect(result).toEqual({
        ref: "#missing",
        location: "com.example.query#main.output",
      });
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
