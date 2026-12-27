import ts from "typescript-ast";
import { publicApiIssues } from "./public-api.mjs";
import { String as Text } from "effect";
import { expect, it } from "vitest";
import {
  checkServiceKeys,
  serviceKeys,
  serviceParameters,
} from "./service-keys.mjs";
import { regressions } from "./integrity.mjs";

const before = `export default defineConfig({
  extends: [strict],
  options: { typeAware: true },
  jsPlugins: [{ name: "app", specifier: "./app.ts" }],
  rules: { "app/check": "error" },
})`;

it.each([
  ['"error"', '"warn"'],
  ['"app/check": "error"', ""],
  ["[strict]", "[]"],
  ["typeAware: true", "typeAware: false"],
  ['name: "app"', 'name: "renamed"'],
  ["extends:", 'ignorePatterns: ["apps/**"], extends:'],
  [
    "extends:",
    'overrides: [{ files: ["*.ts"], rules: { "app/check": "off" } }], extends:',
  ],
])("rejects weakening %s to %s", (from, to) => {
  expect(
    regressions("oxlint.config.ts", before, Text.replace(before, from, to)),
  ).not.toEqual([]);
});

it("allows an additional error and a removed permission", () => {
  const extra = Text.replace(before, "rules: {", 'rules: { extra: "error",');
  expect(regressions("oxlint.config.ts", before, extra)).toEqual([]);
  const site = 'const runtime = [{ file: "a", operations: ["one", "two"] }]';
  expect(
    regressions("runtime.ts", site, Text.replace(site, ', "two"', "")),
  ).toEqual([]);
  expect(
    regressions("runtime.ts", site, Text.replace(site, '"a"', '"b"')),
  ).toHaveLength(2);
});

it("checks ratchet coverage, the suppression baseline and inherited strictness", () => {
  const rules = 'const coverage = { "app/check": "all" } satisfies Coverage';
  expect(
    regressions("ratchet.ts", rules, Text.replace(rules, '"all"', "[]")),
  ).toHaveLength(1);
  expect(
    regressions("inline-directive-baseline.json", "{}", '{"a":["new"]}'),
  ).toHaveLength(1);
  expect(
    regressions(
      "tsconfig.json",
      "{}",
      '{"compilerOptions":{"strictNullChecks":false}}',
    ),
  ).toHaveLength(1);
  expect(
    regressions("tsconfig.json", '{"compilerOptions":{"strict":true}}', "{}"),
  ).toHaveLength(1);
});

it("allows reducing boundary permissions and rejects a new operation", () => {
  const entry =
    'const adapters = [{ files: ["a.ts"], rules: { "boundary/interop": ["error", { operations: ["read", "write"] }] } }]';

  const reduced = Text.replace(entry, ', "write"', "");

  expect(regressions("oxlint.policy.ts", entry, reduced)).toEqual([]);
  expect(regressions("oxlint.policy.ts", reduced, entry)).toHaveLength(1);
});

it("preserves required check commands when adding a new one", () => {
  const current = '{"scripts":{"lint":"check && audit"}}';
  const more = '{"scripts":{"lint":"check && audit && extra"}}';

  expect(regressions("package.json", current, more)).toEqual([]);
  expect(regressions("package.json", more, current)).toHaveLength(1);
});

it.each([
  ['["error", "definition", ["reject"]]', '"error"', '"off"'],
  ['["error", "definition", ["reject"]]', '"definition"', '"other"'],
  ['["error", { operations: ["read"] }]', '"error"', '"warn"'],
  ['["error", { strict: true, operations: ["read"] }]', "true", "false"],
])(
  "retains the settings of an adapter with permissions %s",
  (setting, from, to) => {
    const source = `const entry = { files: ["a.ts"], rules: { adapter: ${setting} } }`;
    expect(
      regressions("oxlint.policy.ts", source, Text.replace(source, from, to)),
    ).not.toEqual([]);
  },
);

it.each([
  ['{"include":["src/**/*","test/**/*"]}', '{"include":["src/**/*"]}'],
  ['{"files":["a.ts","b.ts"]}', '{"files":["a.ts"]}'],
  ["{}", '{"files":["a.ts"]}'],
  ['{"compilerOptions":{"skipLibCheck":false}}', "{}"],
])(
  "keeps compiler inputs and explicit inherited overrides %s",
  (previous, next) => {
    expect(regressions("apps/relay/tsconfig.json", previous, next)).not.toEqual(
      [],
    );
  },
);

it("checks each workspace type-check task and duplicate suppressions", () => {
  expect(
    regressions(
      "apps/relay/package.json",
      '{"scripts":{"type-check":"tsc"}}',
      '{"scripts":{"type-check":"true"}}',
    ),
  ).toHaveLength(1);
  expect(
    regressions(
      "inline-directive-baseline.json",
      '{"a":["entry"]}',
      '{"a":["entry","entry"]}',
    ),
  ).toHaveLength(1);
});

const keySource =
  'import { Context as C } from "effect"; class Items extends C.Service<Items, string>()("app/Items") {}';

it("reports a key collision across files, including references and aliases", () => {
  const first = serviceKeys("a.ts", keySource);

  const second = serviceKeys(
    "b.ts",
    'import { Reference as R } from "effect/Context"; class Other extends R<string>("app/Items", options) {}',
  );

  expect(checkServiceKeys([...first, ...second], [])).toEqual([
    "b.ts:1: Duplicate Context key app/Items first used at a.ts:1",
  ]);
});

it("checks the runtime key independently of import and class syntax", () => {
  const first = serviceKeys("a.ts", keySource);

  const next = serviceKeys(
    "a.ts",
    'import * as C from "effect/Context"; class Items extends C["Service"]<Items>()(`app/Updated`) {}',
  );

  expect(checkServiceKeys(next, first)).toEqual([
    "a.ts:1: Preserve Context key app/Items for a.ts#Items",
  ]);
  expect(checkServiceKeys(first, first)).toEqual([]);
  expect(checkServiceKeys([], first)).toEqual([]);
});

it("rejects blank and computed keys but ignores unrelated service factories", () => {
  const keys = serviceKeys(
    "test.ts",
    `
    import * as E from "effect";
    class A extends E.Context.Service<A>()("  ") {}
    class B extends E.Context.Service<B>()(key) {}
    class C extends Other.Service<C>()("x") {}
    function local(E) { return class extends E.Context.Service()("demo") {} }
  `,
  );

  expect(keys).toHaveLength(2);
  expect(checkServiceKeys(keys, [])).toHaveLength(2);
});

it("checks outer class bindings and reference values across the same namespace", () => {
  const source = `
    import { Context } from "effect";
    export const Catalog = class Impl extends Context.Service<Impl, string>()("app/Items") {};
    export const mode = Context.Reference("app/Items", { defaultValue: () => "read" });
  `;

  const originalKeys = serviceKeys("a.ts", source);

  expect(checkServiceKeys(originalKeys, [])).toEqual([
    "a.ts:4: Duplicate Context key app/Items first used at a.ts:3",
  ]);

  const after = serviceKeys(
    "a.ts",
    Text.replace(source, "app/Items", "app/Other"),
  );

  expect(checkServiceKeys(after, originalKeys)).toEqual([
    "a.ts:3: Preserve Context key app/Items for a.ts#Catalog",
  ]);
});

it("checks direct service values and leaves unapplied class factories alone", () => {
  const keys = serviceKeys(
    "a.ts",
    `
    import { Service as S } from "effect/Context";
    const build = S<Self>();
    const item = S<string>("app/Items");
  `,
  );

  expect(keys).toMatchObject([{ owner: "a.ts#item", key: "app/Items" }]);
});

it("checks imported service implementations on Effect operations, leaving bindings and callbacks alone", () => {
  const path = "operations.ts";

  const options = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
    strict: true,
  };

  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);

  host.readFile = (file) =>
    file === path
      ? `
    import { Context, Effect as E, Layer } from "effect"
    import { SqlClient as DB } from "effect/sql"
    class Store extends Context.Service<Store, { read: () => E.Effect<string> }>()("Store") {}
    const migrate = E.fnUntraced(function* (s: DB.SqlClient) { yield* s.unsafe("select 1") })
    function run(s: Pick<DB.SqlClient, "unsafe">) { return E.asVoid(s.unsafe("select 1")) }
    const get = E.fn("get")(function* (s: Store["Service"]) { return yield* s.read() })
    const read = (s: typeof Store.Service) => s.read()
    const scoped = DB.SqlClient.use((s: DB.SqlClient) => E.succeed(s))
    const layer = (s: DB.SqlClient) => Layer.succeed(DB.SqlClient, s)
    const tag = (key: typeof DB.SqlClient) => E.succeed(key)
    const program = (op: E.Effect<number>) => E.asVoid(op)
    const Format = Context.Reference("Format", { defaultValue: () => "json" })
    const format = (mode: typeof Format.Service) => E.succeed(mode)
  `
      : read(file);

  const program = ts.createProgram([path], options, host);

  expect(serviceParameters(program, [path])).toEqual([
    expect.stringContaining(
      "operations.ts:5: no-service-parameters: Resolve SqlClient",
    ),
    expect.stringContaining(
      "operations.ts:6: no-service-parameters: Resolve SqlClient",
    ),
    expect.stringContaining(
      "operations.ts:7: no-service-parameters: Resolve Store",
    ),
    expect.stringContaining(
      "operations.ts:8: no-service-parameters: Resolve Store",
    ),
  ]);
});

function publicIssues(body, entry = 'export * from "./models"') {
  const options = { noLib: true, types: [] };

  const source = ts.createSourceFile(
    "/models.ts",
    `interface Schema<A = string> { "~effect/Schema/Schema": string; Type: A }
     declare const text: Schema
     ${body}`,
    ts.ScriptTarget.Latest,
    true,
  );

  const index = ts.createSourceFile(
    "/index.ts",
    entry,
    ts.ScriptTarget.Latest,
    true,
  );

  const files = new Map([
    [index.fileName, index],
    [source.fileName, source],
  ]);

  const program = ts.createProgram([index.fileName], options, {
    ...ts.createCompilerHost(options),
    fileExists: (path) => files.has(path),
    getSourceFile: (path) => files.get(path),
  });

  return publicApiIssues(program);
}

it("checks the exported model, its type and their documentation independently", () => {
  const issues = publicIssues(`
    export const Name = text
    /** Validates a handle. */
    export const Handle = text
    /** Decoded handle. */
    export type Handle = typeof Handle.Type
    /** Validates a key. */
    export const Key = text
    export type Key = typeof Handle.Type
    export function lookup() {}
  `);

  expect(issues).toEqual([
    expect.stringContaining("lookup needs public JSDoc"),
    expect.stringContaining("Name needs public JSDoc"),
    expect.stringContaining("Name needs export type Name = typeof Name.Type"),
    expect.stringContaining("Handle must link to its schema"),
    expect.stringContaining("Key needs public JSDoc"),
    expect.stringContaining("Key needs export type Key = typeof Key.Type"),
  ]);
});

it("accepts only the exact decoded shape as a named schema interface", () => {
  const issues = publicIssues(`
    interface Shape { readonly id: string }
    interface Unrelated { readonly id: string }
    /** Decodes a document. */
    export declare const Document: Schema<Shape>
    /** The decoded {@link Document}. */
    export interface Document extends Shape { readonly id: string }
    /** Decodes a record. */
    export declare const Record: Schema<Shape>
    /** Adds a field missing from {@link Record}. */
    export interface Record extends Shape { readonly extra?: string }
    /** Decodes a handle. */
    export declare const Handle: Schema<Shape>
    /** Narrows the id in {@link Handle}. */
    export interface Handle extends Shape { readonly id: "self" }
    /** Decodes a key. */
    export declare const Key: Schema<Shape>
    /** Duplicates the fields of {@link Key}. */
    export interface Key extends Unrelated {}
  `);

  expect(issues).toEqual([
    expect.stringContaining("Record needs export type Record"),
    expect.stringContaining("Handle needs export type Handle"),
    expect.stringContaining("Key needs export type Key"),
  ]);
});

it("accepts documented models, native interfaces and conversion codecs", () => {
  expect(
    publicIssues(`
    const local = text
    /** Validates a name. */
    export const Name = local
    /** The name checked by {@link Name}. */
    export type Name = typeof Name.Type
    /** Native {@link Link}. */
    export interface Link { readonly bytes: string }
    /** Validates a link. */
    export declare const Link: Schema<Link>
    interface decodeTo extends Schema {}
    /** Decodes a name from a string. */
    export declare const NameFromString: decodeTo
  `),
  ).toEqual([]);
});

const privateValue = `
  export const Model = text
  /** A public model. */
  export type Model = typeof Model.Type
`;

it.each(["{ Model }", "*", "* as Models"])(
  "only checks public types through export type %s",
  (clause) => {
    expect(
      publicIssues(privateValue, "export type " + clause + ' from "./models"'),
    ).toEqual([]);
    expect(
      publicIssues(privateValue, "export " + clause + ' from "./models"'),
    ).toHaveLength(2);
  },
);

it("checks a runtime export even after seeing the same model as a type", () => {
  expect(
    publicIssues(
      privateValue,
      'export type { Model } from "./models"; export * as Models from "./models"',
    ),
  ).toHaveLength(2);
});

it("checks only the first overload for documentation", () => {
  const signatures = `
    export function read(id: string): string
    export function read(id: number): number
    export function read(id: string | number) { return id }
  `;

  expect(
    publicIssues("/** Look up a record by key or number. */" + signatures),
  ).toEqual([]);
  expect(publicIssues(signatures)).toHaveLength(1);
});

it("requires a native interface to link to its schema", () => {
  expect(
    publicIssues(`
    /** Native link. */
    export interface Link { readonly bytes: string }
    /** Validates a link. */
    export declare const Link: Schema<Link>
  `),
  ).toEqual([expect.stringContaining("Link must link to its schema")]);
});
