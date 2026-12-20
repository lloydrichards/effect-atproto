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

it("resolves a bare external NSID and preserves independent optional and nullable fields", () => {
  const query = operation('{"type":"ref","ref":"com.example.object"}');

  const referenced = source(
    "com.example.object",
    `{"main":{"type":"object","required":["label"],"nullable":["label"],"properties":{
      "label":{"type":"string"},"enabled":{"type":"boolean"}
    }}}`,
  );

  return Effect.runPromise(
    Effect.gen(function* () {
      const first = yield* generate([query, referenced]);
      const second = yield* generate([referenced, query]);

      expect(first).toBe(second);
      expect(first).toContain('Xrpc.query("com.example.query"');
      expect(first).toContain("label: Schema.NullOr(Schema.String)");
      expect(first).toContain("enabled: Schema.optionalKey(Schema.Boolean)");
    }),
  );
});

it("emits a bodyless operation with no unused schema import", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const emitted = yield* generate([
        source("com.example.nothing", '{"main":{"type":"procedure"}}'),
      ]);

      expect(emitted).toContain('Xrpc.procedure("com.example.nothing"');
      expect(emitted).not.toContain('from "effect"');
    }),
  ));

it("emits an XRPC byte stream for a non-JSON media type", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const emitted = yield* generate([
        source(
          "com.example.download",
          '{"main":{"type":"query","output":{"encoding":"application/vnd.ipld.car"}}}',
        ),
      ]);

      expect(emitted).toContain(
        'output: XrpcBody.bytes("application/vnd.ipld.car")',
      );
    }),
  ));

it("emits subscription fragments with native CBOR bytes and links", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const emitted = yield* generate([
        source(
          "com.example.stream",
          `{
            "main": {
              "type": "subscription",
              "parameters": {"type": "params", "properties": {"cursor": {"type": "integer"}}},
              "message": {"schema": {"type": "union", "refs": ["#commit", "com.example.stream#info"]}},
              "errors": [{"name": "FutureCursor"}]
            },
            "commit": {
              "type": "object",
              "required": ["blocks", "op"],
              "properties": {
                "blocks": {"type": "bytes", "minLength": 1, "maxLength": 400},
                "op": {"type": "ref", "ref": "#repoOp"}
              }
            },
            "repoOp": {
              "type": "object",
              "required": ["cid"],
              "nullable": ["cid"],
              "properties": {"cid": {"type": "cid-link"}}
            },
            "info": {
              "type": "object",
              "required": ["name"],
              "properties": {"name": {"type": "string", "knownValues": ["OutdatedCursor"]}}
            }
          }`,
        ),
      ]);

      expect(emitted).toContain('Xrpc.subscription("com.example.stream"');
      expect(emitted).toContain("cursor: Schema.optionalKey(Schema.Int)");
      expect(emitted).toContain('"#commit": Schema.Struct');
      expect(emitted).toContain(
        "Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(400))",
      );
      expect(emitted).toContain("cid: Schema.NullOr(LexCbor.CidLink)");
      expect(emitted).toContain(
        '"#info": Schema.Struct({name: Schema.String})',
      );
      expect(emitted).toContain('errors: ["FutureCursor"]');
      expect(emitted).not.toContain("$type");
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

it("generates a standalone collection with nested open unions and canonical external tags", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const record = source(
        "com.example.entry",
        `{
      "main":{"type":"record","key":"literal:self","record":{"type":"object","nullable":["items"],"properties":{
        "items":{"type":"array","items":{"type":"union","refs":["#image","com.example.link#main","com.example.note"]}}
      }}},
      "image":{"type":"object","required":["alt"],"properties":{"alt":{"type":"string"}}}
    }`,
      );

      const link = source(
        "com.example.link",
        '{"main":{"type":"object","properties":{}}}',
      );

      const note = source(
        "com.example.note",
        '{"main":{"type":"record","key":"tid","record":{"type":"object","required":["text"],"properties":{"text":{"type":"string"}}}}}',
      );

      const emitted = yield* generate([record, link, note]);

      expect(emitted).toContain(
        'Collection.make("com.example.entry", {key: Schema.Literal("self")',
      );
      expect(emitted).toContain(
        "Schema.optionalKey(Schema.NullOr(Schema.Array(",
      );
      expect(emitted).toContain(
        'Lexicon.openUnion([Lexicon.typedObject("com.example.entry#image"',
      );
      expect(emitted).toContain('Lexicon.typedObject("com.example.link", {})');
      expect(emitted).toContain(
        'Lexicon.typedObject("com.example.note", {text: Schema.String})',
      );
      expect(emitted).not.toContain("Xrpc");
    }),
  ));

it.each([
  ['"key":"any"', "Syntax.RecordKey"],
  ['"key":"nsid"', "Syntax.Nsid"],
  ['"key":"tid"', "key: Tid"],
])("generates the %s record key rule", (rule, emitted) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const result = yield* generate([
        source(
          "com.example.entry",
          `{"main":{"type":"record",${rule},"record":{"type":"object","properties":{}}}}`,
        ),
      ]);

      expect(result).toContain(emitted);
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

it("emits a standalone record with only format imports when all fields use named codecs", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const generated = yield* generate([
        source(
          "com.example.follow",
          `{
      "main": {"type":"record", "key":"tid","record":{
        "type":"object","required":["subject"],"properties":{"subject":{"type":"string","format":"did"}}
      }}
    }`,
        ),
      ]);

      expect(generated).toContain("subject: Identity.Did");
      expect(generated).not.toContain('from "effect"');
    }),
  ));
