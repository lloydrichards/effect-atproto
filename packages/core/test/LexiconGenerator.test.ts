import { Array as Arr, Effect, Record as Rec, Result, Schema } from "effect";
import { expect, it } from "vitest";
import {
  Document,
  DocumentFromJsonString,
  check as extension,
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

it("checks unused definitions only when their fragments are requested", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const input = source(
        "com.example.notes",
        `{"main":{"type":"query"},"unused":{"type":"object","properties":{
          "note":{"type":"ref","ref":"#missing"}
        }}}`,
      );

      yield* generate([input]);

      const error = yield* Effect.flip(generate([input], { fragments: true }));

      expect(error.location).toBe("com.example.notes#unused.note");
      expect(error.reason).toEqual({
        _tag: "UnresolvedReference",
        ref: "#missing",
      });
    }),
  ));

it("orders standalone fragments independently of file and definition order", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const label = source("com.example.label", '{"main":{"type":"string"}}');

      const first =
        '"first":{"type":"object","properties":{"label":{"type":"ref","ref":"com.example.label"}}}';

      const last = '"last":{"type":"string","const":"end"}';

      const defs = (a: string, b: string) =>
        source("com.example.defs", `{${a},${b}}`);

      const left = yield* generate([label, defs(first, last)], {
        fragments: true,
      });

      const right = yield* generate([defs(last, first), label], {
        fragments: true,
      });

      expect(left).toBe(right);
    }),
  ));

it("rejects an invalid definition name alongside a valid main definition", () => {
  const input = source(
    "com.example.query",
    '{"main":{"type":"query"},"bad#name":{"type":"string"}}',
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

// https://atproto.com/specs/lexicon#field-type-definitions
it.each([
  ['{"type":"integer","maximum":10,"default":50}', "default"],
  ['{"type":"integer","enum":[0,1],"default":2}', "default"],
  ['{"type":"string","enum":["new"],"const":"old"}', "const"],
  ['{"type":"boolean","const":false,"default":false}', "const and default"],
  ['{"type":"integer","minimum":1,"enum":[0,1]}', "enum member"],
  ['{"type":"string","format":"did","const":"alice"}', "const"],
  ['{"type":"string","maxLength":1,"enum":["a","é"]}', "enum member"],
])("reports contradictory constraints on %s at the field", (field, message) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        generate([
          source(
            "com.example.query",
            `{"main":{
          "type":"query","parameters":{"type":"params","properties":{
            "limit":${field}
          }}
        }}`,
          ),
        ]),
      );

      expect(error.location).toBe("com.example.query#main.parameters.limit");
      expect(error.reason._tag).toBe("UnsupportedDefinition");
      expect(error.message).toContain(message);
    }),
  ),
);

it.each([
  '{"type":"integer","enum":[]}',
  '{"type":"string","enum":["one",2]}',
  '{"type":"integer","const":1.5}',
  '{"type":"boolean","enum":[true]}',
])("rejects malformed literals in %s", (field) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const body = `{"type":"object","properties":{"value":${field}}}`;
      const error = yield* Effect.flip(generate([operation(body)]));
      expect(error.location).toBe("com.example.query#main.output.value");
      expect(error.reason._tag).toBe("InvalidDefinition");
    }),
  ),
);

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

const pattern = extension({
  on: "string",
  argument: Schema.String,
  from: "./checks.js",
  name: "pattern",
  args: (value) => Result.succeed([new RegExp(value, "u").source]),
});

const checkedParam = (field: string) =>
  source(
    "com.example.search",
    `{"main":{"type":"query","parameters":{"type":"params","properties":{"q":${field}}}}}`,
  );

it.each([
  ['{"type":"string","x-other":1}', "x-other", "Unregistered"],
  ['{"type":"integer","x-pattern":"."}', "x-pattern", "string definition"],
  ['{"type":"string","x-pattern":1}', "x-pattern", "Invalid extension"],
  ['{"type":"string","x-pattern":"["}', "x-pattern", "Invalid extension"],
  ['{"type":"string","default":"ok","x-pattern":"."}', "x-pattern", "default"],
])("locates invalid extension use on %s", (field, key, message) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        generate([checkedParam(field)], {
          extensions: { "x-pattern": pattern },
        }),
      );

      expect(error.location).toBe(
        `com.example.search#main.parameters.q.${key}`,
      );
      expect(error.message).toContain(message);
    }),
  ),
);

it("reports a rule's intentional failure at the extension path", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const doc = operation(
        '{"type":"object","properties":{},"x-field":"minutes"}',
      );

      const field = extension({
        on: "object",
        argument: Schema.String,
        from: "./checks.js",
        name: "required",
        args: (key, site) =>
          site.declaredKeys.includes(key)
            ? Result.succeed([key])
            : Result.fail("Expected a declared field."),
      });

      const error = yield* Effect.flip(
        generate([doc], { extensions: { "x-field": field } }),
      );

      expect(error.location).toBe("com.example.query#main.output.x-field");
      expect(error.reason).toMatchObject({
        _tag: "UnsupportedDefinition",
        detail: "Expected a declared field.",
      });
    }),
  ));

it("keeps standard fields strict and requires explicit registration", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const field = checkedParam('{"type":"string","x-pattern":"."}');

      const typo = checkedParam(
        '{"type":"string","x-pattern":".","minLenght":2}',
      );

      const extensions = { "x-pattern": pattern };

      const unknown = yield* Effect.flip(generate([field]));
      const malformed = yield* Effect.flip(generate([typo], { extensions }));

      expect(unknown.location).toBe(
        "com.example.search#main.parameters.q.x-pattern",
      );
      expect(malformed.reason._tag).toBe("InvalidDefinition");
    }),
  ));

it("rejects malformed bindings and non-JSON factory arguments", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const field = checkedParam('{"type":"string","x-pattern":"."}');

      const invalid = yield* Effect.flip(
        generate([field], {
          extensions: { "x-pattern": { ...pattern, name: "filter()" } },
        }),
      );

      const nonJson = yield* Effect.flip(
        generate([field], {
          extensions: {
            "x-pattern": {
              ...pattern,
              resolve: () => Effect.succeed([Infinity]),
            },
          },
        }),
      );

      expect(invalid.location).toBe("extensions.x-pattern");
      expect(nonJson.location).toBe(
        "com.example.search#main.parameters.q.x-pattern",
      );
      expect(nonJson.reason._tag).toBe("InvalidDefinition");
    }),
  ));

it("rejects object checks where CBOR drops extra keys", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const subscription = source(
        "com.example.stream",
        `{
          "main":{"type":"subscription","message":{"schema":{"type":"union","refs":["#event"]}}},
          "event":{"type":"object","properties":{},"x-strict":true}
        }`,
      );

      const error = yield* Effect.flip(
        generate([subscription], {
          extensions: {
            "x-strict": extension({
              on: "object",
              from: "./checks.js",
              name: "strictKeys",
              argument: Schema.Boolean,
            }),
          },
        }),
      );

      expect(error.location).toBe("com.example.stream#event.x-strict");
      expect(error.message).toContain("CBOR");
    }),
  ));
