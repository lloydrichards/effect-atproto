import { Effect } from "effect";
import { expect, it } from "vitest";
import { generate } from "../scripts/lexicon/Generate.js";

const source = (id: string, defs: string) => ({
  name: id + ".json",
  contents: `{"lexicon":1,"id":"${id}","defs":${defs}}`,
});

const operation = (body: string) =>
  source(
    "com.example.query",
    `{"main":{"type":"query","output":{"encoding":"application/json","schema":${body}}}}`,
  );

// scripts/check-package.sh compiles and runs the successful examples from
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

it("diagnoses a recursive object reference", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        generate([
          source(
            "com.example.query",
            `{
          "main":{"type":"query","output":{"encoding":"application/json","schema":{"type":"ref","ref":"#cycle"}}},
          "cycle":{"type":"object","properties":{"next":{"type":"ref","ref":"#cycle"}}}
        }`,
          ),
        ]),
      );

      expect(error.location).toBe("com.example.query#cycle.next");
      expect(error.message).toContain("Recursive reference");
    }),
  ));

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
