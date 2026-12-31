import { Schema } from "effect";
import { Nsid } from "../Syntax.js";

const Kind = <const T extends string>(type: T) => ({
  type: Schema.Literal(type),
  description: Schema.optionalKey(Schema.String),
});

const Bounds = {
  minLength: Schema.optionalKey(Schema.Natural),
  maxLength: Schema.optionalKey(Schema.Natural),
};

const ObjectFields = {
  properties: Schema.Record(Schema.String, Schema.JsonObject),
  required: Schema.optionalKey(Schema.Array(Schema.String)),
};

const ObjectNode = Schema.Struct({
  ...Kind("object"),
  ...ObjectFields,
  nullable: Schema.optionalKey(Schema.Array(Schema.String)),
});

const UnionNode = Schema.Struct({
  ...Kind("union"),
  refs: Schema.Array(Schema.String),
  closed: Schema.optionalKey(Schema.Boolean),
});

/** @internal */
export const RecordNode = Schema.Struct({
  ...Kind("record"),
  key: Schema.String,
  record: ObjectNode,
});

/** @internal */
export const Node = Schema.Union([
  Schema.Struct({
    ...Kind("boolean"),
    default: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    ...Kind("integer"),
    minimum: Schema.optionalKey(Schema.Int),
    maximum: Schema.optionalKey(Schema.Int),
    default: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    ...Kind("string"),
    ...Bounds,
    minGraphemes: Schema.optionalKey(Schema.Natural),
    maxGraphemes: Schema.optionalKey(Schema.Natural),
    format: Schema.optionalKey(
      Schema.Literals([
        "at-identifier",
        "at-uri",
        "cid",
        "datetime",
        "did",
        "handle",
        "language",
        "nsid",
        "record-key",
        "tid",
        "uri",
      ]),
    ),
    knownValues: Schema.optionalKey(Schema.Array(Schema.String)),
    default: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    ...Kind("array"),
    ...Bounds,
    items: Schema.JsonObject,
  }),
  UnionNode,
  ObjectNode,
  Schema.Struct({
    ...Kind("blob"),
    accept: Schema.optionalKey(Schema.Array(Schema.String)),
    maxSize: Schema.optionalKey(Schema.Natural),
  }),
  Schema.Struct({ ...Kind("bytes"), ...Bounds }),
  Schema.Struct(Kind("cid-link")),
  Schema.Struct({ ...Kind("ref"), ref: Schema.String }),
  Schema.Struct(Kind("unknown")),
]);

/** @internal */
export type Node = typeof Node.Type;

const Body = Schema.Union([
  Schema.Struct({
    encoding: Schema.Literal("application/json"),
    description: Schema.optionalKey(Schema.String),
    schema: Schema.JsonObject,
  }),
  Schema.Struct({
    encoding: Schema.String.check(
      Schema.isPattern(
        /^(?!application\/json$)(?:\*\/\*|[a-z0-9!#$&^_.+-]+\/(?:\*|[a-z0-9!#$&^_.+-]+))$/i,
      ),
    ),
    description: Schema.optionalKey(Schema.String),
  }),
]);

const Endpoint = {
  parameters: Schema.optionalKey(
    Schema.Struct({ ...Kind("params"), ...ObjectFields }),
  ),
  errors: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        name: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]*$/)),
        description: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
};

/** @internal */
export const Operation = Schema.Union([
  Schema.Struct({
    ...Kind("query"),
    ...Endpoint,
    output: Schema.optionalKey(Body),
  }),
  Schema.Struct({
    ...Kind("procedure"),
    ...Endpoint,
    input: Schema.optionalKey(Body),
    output: Schema.optionalKey(Body),
  }),
  Schema.Struct({
    ...Kind("subscription"),
    ...Endpoint,
    message: Schema.Struct({
      description: Schema.optionalKey(Schema.String),
      schema: UnionNode,
    }),
  }),
]);

/** @internal */
export const DocumentFields = {
  lexicon: Schema.Literal(1),
  id: Nsid,
  description: Schema.optionalKey(Schema.String),
  defs: Schema.Record(Schema.String, Schema.JsonObject).check(
    Schema.isMinProperties(1),
    Schema.isPropertyNames(
      Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]*$/)),
    ),
  ),
};
