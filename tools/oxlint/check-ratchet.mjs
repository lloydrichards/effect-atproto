import { Array as Arr, Effect, Record as Rec, String as Text } from "effect";
import { overlaps, parseDiff } from "./anti-slop/modes/changed.ts";
import { auditCoverage } from "./ratchet.ts";
import { verifyNative } from "./native.ts";
import { fail, scan } from "./scan.mjs";

// Also exercise the existing preset rule without registering it twice.
const coverage = {
  ...auditCoverage,
  "anti-slop-effect/require-named-effect-fn": "all",
};

const service = `import { Context, Effect, Layer } from "effect";
export class Users extends Context.Service<Users, Shape>()("app/Users", {
  make: Effect.gen(function* () { return { find: Effect.fn("Users.find")(function* () { return yield* read }) } })
}) { static readonly layer = Layer.effect(this, this.make) }`;

const hooks =
  'import { useMachine, useActorRef, useSelector } from "@xstate/react"; ';

const machine = 'import { setup } from "xstate"; ';

const branch =
  'switch (item.type) { case "get": return 1; case "put": return 2 }';

const sqlBody = (body) =>
  'import { Effect, pipe } from "effect"; import { SqlClient } from "effect/sql"; ' +
  'import { HttpClient } from "effect/http"; ' +
  `Effect.gen(function*(){ const sql = yield* SqlClient.SqlClient; ${body} })`;

// One rejected example and one nearby valid use, run with the project's plugin registrations.
const examples = {
  "anti-slop-effect/no-network-in-transaction": [
    sqlBody("yield* sql.withTransaction(HttpClient.get(url))"),
    sqlBody(
      "yield* job.pipe(sql.withTransaction, Effect.andThen(HttpClient.get(url)))",
    ),
  ],
  "anti-slop-effect/no-unbounded-buffer": [
    'import { Queue } from "effect"; Queue.make<string>()',
    'import { Queue } from "effect"; Queue.make<string>({capacity: 16})',
  ],
  "anti-slop-effect/no-detached-fiber": [
    'import { Effect } from "effect"; Effect.forkDetach(job)',
    'import { Effect } from "effect"; Effect.forkScoped(job)',
  ],
  "anti-slop-effect/no-redacted-telemetry": [
    'import { Effect, Redacted } from "effect"; Effect.logError(Redacted.value(secret))',
    'import { Effect, Redacted } from "effect"; Effect.logInfo("configured", Redacted.value(value).length > 0)',
  ],
  "anti-slop-effect/require-named-effect-fn": [
    'import { Effect as E } from "effect"; E.fn("read")(body)',
    'import { Effect as E } from "effect"; E.fn("Tid.Generator.next")(body)',
  ],
  "effecttsgo/sql-tagged-row-type-to-sql-schema": [
    'import { Effect } from "effect"; import { SqlClient } from "effect/sql"; export const rows = Effect.gen(function* () { const sql = yield* SqlClient.SqlClient; return yield* sql<{ id: string }>`SELECT id FROM item` })',
    `import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

export const rows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* Schema.decodeUnknownEffect(
    Schema.Array(Schema.Struct({ id: Schema.String })),
  )(yield* sql\`SELECT id FROM item\`);
});`,
  ],

  "effecttsgo/effect-do-notation": [
    "import { Effect } from \"effect\"; export const example = Effect.Do.pipe(Effect.bind('a', () => Effect.succeed(1)))",
    `import { Effect } from "effect";

export const example = Effect.gen(function* () {
  const a = yield* Effect.succeed(1);

  return { a };
});`,
  ],
  "effecttsgo/for-loop-push-to-for-each": [
    'import { Effect } from "effect"; export const run = Effect.gen(function* () { const results: number[] = []; for (const n of [1,2]) { results.push(yield* Effect.succeed(n)); } return results })',
    `import { Effect } from "effect";

export const run = Effect.forEach([1, 2], (n) => Effect.succeed(n));`,
  ],
  "effecttsgo/nested-effect-gen-yield": [
    'import { Effect } from "effect"; export const run = Effect.gen(function*(){return yield* Effect.gen(function*(){ return yield* Effect.succeed(1) })})',
    `import { Effect } from "effect";

export const run = Effect.succeed(1);`,
  ],
  "effecttsgo/prefer-schema-type-property": [
    'import { Schema } from "effect"; const Item = Schema.String; export type T = Schema.Schema.Type<typeof Item>',
    `import { Schema } from "effect";

export const Item = Schema.String;

export type Item = typeof Item.Type;`,
  ],
  "effecttsgo/provide-merge-all-to-array": [
    'import { Effect, Layer } from "effect"; export const run = Effect.provide(Effect.void, Layer.mergeAll(Layer.empty, Layer.empty))',
    `import { Effect, Layer } from "effect";

export const run = Effect.provide(Effect.void, [Layer.empty, Layer.empty]);`,
  ],
  "effecttsgo/service-not-as-class": [
    "import { Context } from \"effect\"; export const Item = Context.Service<string>('Item')",
    `import { Context } from "effect";

export class Item extends Context.Service<Item, string>()("Item") {}`,
  ],
  "effecttsgo/type-union-to-schema-union": [
    'import { Schema } from "effect"; const A = Schema.String; const B = Schema.Number; export type T = typeof A.Type | typeof B.Type',
    `import { Schema } from "effect";

export const Item = Schema.Union([Schema.String, Schema.Finite]);

export type Item = typeof Item.Type;`,
  ],

  "landmines/strict-msw": [
    'import { setupServer } from "msw/node"; const server = setupServer(); server.listen()',
    'import { setupServer } from "msw/node"; const server = setupServer(); server.listen({onUnhandledRequest:"error"})',
  ],
  "landmines/no-fixed-sleep": [
    'it("loads",async () => {await new Promise(resolve => setTimeout(resolve, 100))})',
    'it("loads",async () => {await ready()})',
  ],
  "landmines/no-unsignaled-poll": [
    "expect.poll(() => requests.length).toBe(1)",
    'expect.poll(() => page.title()).toBe("ready")',
  ],
  "landmines/no-flake-masking": [
    'it("loads", { retry: 3 }, run)',
    'it("loads", run)',
  ],
  "ai-guard/no-assertionless-test": [
    'import {it} from "vitest"; it("loads",()=>{load()})',
    'import {it,expect} from "vitest"; it("loads",()=>{expect(load()).toBe(1)})',
    'import {it} from "vitest"; import {check as verify} from "./support/properties.js"; it("checks", () => verify(schema, property))',
  ],
  "ai-guard/no-placeholder-implementation": [
    'function load(){throw new Error("Not implemented")}',
    'function load(){throw new Error("Invalid account ID")}',
  ],
  "ai-guard/no-test-env-branch": [
    'const isTest = process.env.NODE_ENV === "test"; function load(){if(isTest)return {ok:true};return fetch(url)}',
    'function load(){if(process.env.NODE_ENV === "test")log();return fetch(url)}',
  ],
  "ai-guard/no-tautological-assertion": [
    'import {it,expect} from "vitest"; it("loads",()=>expect(x).toEqual(x))',
    'import {it,expect} from "vitest"; it("loads",()=>expect(load()).toEqual(x))',
  ],
  "ai-guard/no-undeclared-import": [
    'import api from "unlisted-fixture-module"',
    'import {Effect} from "effect"',
  ],
  "ai-guard/no-silent-fallback": [
    "async function load(){try{return await fetch(url)}catch{return []}}",
    "async function load(){try{return await fetch(url)}catch(error){throw error}}",
  ],
  "effect/noAliasTestLayer": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; class Users { static Test = Users.Live }',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; class Users { static Test = makeTestLayer() }',
  ],
  "effect/noEagerAcquire": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.acquireRelease(Effect.succeed(open()), close)',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.acquireRelease(Effect.sync(open), close)',
  ],
  "effect/noManagedRuntimeInEffect": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.gen(function*(){const rt=ManagedRuntime.make(layer)})',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; const rt=ManagedRuntime.make(layer)',
  ],
  "effect/noPerCallCacheConstruction": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; const load=Effect.fn("Cache.load")(function*(){return yield* Effect.cached(fetchData)})',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; const data=Effect.cached(fetchData)',
  ],
  "effect/noPointFreeLog": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.forEach(lines, Console.log)',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.forEach(lines, line => Console.log(line))',
  ],
  "effect/noRunCollectOnUnboundedStream": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Stream.runCollect(Stream.fromQueue(queue))',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Stream.runCollect(Stream.fromQueue(queue).pipe(Stream.take(1)))',
  ],
  "effect/noSilentCatchAll": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.catch(() => Effect.void)',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.catch(error => Effect.logError(error))',
  ],
  "effect/noUnboundedConcurrency": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.forEach(items, run, {concurrency:"unbounded"})',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; Effect.forEach(items, run, {concurrency:4})',
  ],
  "effect/requireSuppressionReason": [
    "// @ts-expect-error\nwrong()",
    "// @ts-expect-error -- Testing invalid input\nwrong()",
  ],
  "effect/requireForceKillAfter": [
    'import { ChildProcess } from "effect/process";ChildProcess.make("echo")',
    'import { ChildProcess } from "effect/process";ChildProcess.make("echo",{forceKillAfter:"5 seconds"})',
  ],
  "effect/noLocaleCompare": [
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; a.localeCompare(b)',
    'import { Effect, ManagedRuntime, Stream, Console } from "effect"; compare(a,b)',
  ],
  "effect/noDynamicImports": [
    'consume(import("./view"))',
    'const view = import("./view")',
    'Effect.tryPromise({ try: () => import("./view"), catch: onError })',
  ],
  "enfect/effect-promise-vs-trypromise": [
    "Effect.promise(load)",
    "Effect.tryPromise({try: load,catch: onError})",
  ],
  "enfect/prefer-redacted-config": [
    'Config.String("API_KEY")',
    'Config.Redacted("API_KEY")',
  ],
  "enfect/avoid-option-getorthrow": [
    "O.getOrThrow(opt)",
    "O.getOrElse(opt,fallback)",
  ],
  "enfect/effect-run-in-body": [
    "export function load(){return Effect.runPromise(value)}",
    "export function load(){return value}",
    "export function load(Effect){return Effect.runPromise(value)}",
  ],
  "enfect/no-cause-in-http-response": [
    "Effect.catch(error => new Response(error.message))",
    'Effect.catch(error => new Response("Request failed"))',
  ],
  "enfect/no-effect-ignore-then-as": [
    "task.pipe(Effect.ignore,Effect.as(value))",
    "task.pipe(Effect.as(value))",
  ],
  "enfect/avoid-expect-in-if": [
    "if (result) expect(result).toBe(true)",
    "expect(result).toBe(true)",
  ],
  "enfect/yield-in-for-loop": [
    "Effect.gen(function*(){for (const item of items) yield* run(item)})",
    "Effect.forEach(items,run,{concurrency:1})",
  ],
  "enfect/prefer-duration-constructors": [
    "Effect.sleep(1000)",
    "Effect.sleep(Duration.seconds(1))",
  ],
  "enfect/avoid-mutable-state": [
    "Layer.effect(Tag,Effect.gen(function*(){let count=0; return {next:()=>++count}}))",
    "Layer.effect(Tag,Effect.gen(function*(){const count=yield* Ref.make(0);return {count}}))",
  ],
  "enfect/prefer-option-over-null": [
    "type Name=string | null",
    "type Name=Option.Option<string>",
  ],

  "anti-slop/max-ternary-depth": [
    "a ? b : c ? d : e ? f : g",
    "a ? b : c ? d : e",
  ],
  "anti-slop/no-conditional-spread": ["f(...(xs ?? []))", "f(...xs)"],
  "anti-slop/no-dev-env-branch": [
    "const data = import.meta.env.DEV ? fakeData : await fetchData()",
    "function log(process) { if (process.env.NODE_ENV === 'development') trace() }",
  ],
  "anti-slop/no-disabled-type-assertion-rules": [
    "// oxlint-disable-next-line typescript/no-unsafe-type-assertion\nvalue as number",
    "// Document typescript/no-unsafe-type-assertion",
  ],
  "anti-slop/no-instanceof": [
    "value instanceof Error",
    "Predicate.isError(value)",
  ],
  "anti-slop/no-reprovide-ambient-service": [
    'import { Effect, Layer } from "effect"; import * as HttpClient from "effect/http/HttpClient"; Layer.effect(Store, Effect.gen(function*(){ const client = yield* HttpClient.HttpClient; return { run: () => task.pipe(Effect.provideService(HttpClient.HttpClient, client)) } }))',
    "Layer.effect(Store, Effect.gen(function*(){ const db = yield* Db; return { read: () => db.get() } }))",
  ],
  "anti-slop-effect/prefer-byte-size": [
    "const maxBytesPerFrame = 8 * 1024 * 1024",
    "const maxFrameBytes = ByteSize.mebibytes(8); const nanos = 1_000_000",
  ],
  "anti-slop-effect/prefer-effect-match": [
    'function read(x) { if (x.$type === "a") { const a = get(x); return a } const b = 2; if (x.$type === "b") return b; return 3 }',
    'function read(x,y) { if (x.kind === "a") return 1; const next = refresh(x); if (x.kind === "b") return next; if (y.kind === "c") return 2 }',
  ],
  "anti-slop-effect/no-manual-tagged-union": [
    'type Write = { action: "create" } | { action: "delete" }',
    'type Wire = { action: "create" } | { action: "delete" }; export type { Wire as Request }',
  ],
  "anti-slop-effect/no-manual-tagged-type": [
    'type Read = { _tag: "Read" }',
    'type Read = Extract<Message, { _tag: "Read" }>; type Other = Exclude<Message, { readonly _tag: "Read" }>',
  ],
  "anti-slop-effect/no-ordie-in-service-construction": [
    Text.replace(
      service,
      "return { find",
      "yield* load.pipe(Effect.orDie); return { find",
    ),
    Text.replace(service, "yield* read", "yield* read.pipe(Effect.orDie)"),
  ],
  "anti-slop-effect/no-service-parameters": [
    'import { Context } from "effect"; const run = (ctx: Context.Context<Store>) => task(ctx)',
    "const run = (name: string) => task(name)",
  ],
  "anti-slop-effect/no-static-effect-service-forwarders": [
    Text.slice(service, 0, -1) +
      "; static readonly find = (id: string) => Effect.gen(function*(){ const users = yield* Users; return yield* users.find(id) }) }",
    service,
  ],
  "anti-slop-effect/no-test-code-in-src": [
    "export const layerFake = 1",
    "export const layer = setup()",
  ],
  "anti-slop-effect/no-constant-retry-filter": [
    'import { Effect } from "effect"; Effect.retry({ times: 2, while: () => true })',
    'import { Effect } from "effect"; Effect.retry({ times: 2 })',
    'import { Effect } from "effect"; Effect.retry({ times: 2, while: () => false })',
    'import { Effect } from "effect"; Effect.retry({ times: 2, until: () => true })',
    'import { Effect } from "effect"; Effect.retry({ times: 2, until: e => e.terminal })',
    'import { Effect } from "effect"; Effect.retry({ while: () => true, ...options })',
    'import { Effect } from "effect"; function run(Effect) { Effect.retry({ while: () => true }) }',
  ],
  "anti-slop-effect/review-retry-filter": [
    'import { Effect as E } from "effect"; request.pipe(E.retry({ times: 2 }))',
    'import { Effect } from "effect"; Effect.retry(request, { times: 2, while: transient })',
    'import { Effect } from "effect"; Effect.retry(request, { times: 2, until: terminal })',
    'import { Effect } from "effect"; Effect.retry(request, { ...policy, times: 2 })',
    'import { Effect } from "effect"; function run(Effect) { Effect.retry({ times: 2 }) }',
    'import { Effect } from "effect"; Effect.retry({ times: 0 })',
    'import { Effect, Schedule } from "effect"; Effect.retry(job, Schedule.recurs(0))',
    'import { Effect, Schedule } from "effect"; Effect.retry(job, { schedule: Schedule.recurs(2), while: transient })',
    'import { Effect, Schedule } from "effect"; function run(Schedule) { Effect.retry(job, Schedule.recurs(3)) }',
    'import { Effect } from "effect"; Effect.retry({ times: 2, schedule: transientOnly })',
    'import { Effect } from "effect"; const opts = { times: 2 }; opts.while = transient; Effect.retry(opts)',
    'import { Effect, Schedule } from "effect"; Effect.retry({ times: 2, schedule: Schedule.spaced(10), while: transient })',
    'import { Effect, Schedule } from "effect"; function run(Schedule) { Effect.retry({ times: 2, schedule: Schedule.spaced(10) }) }',
  ],
  "anti-slop-effect/no-input-sized-concurrency": [
    'import * as E from "effect/Effect"; E.forEach(items, run, { concurrency: items.length })',
    'import { Effect } from "effect"; Effect.all(items, { concurrency: pool.length })',
    'import { Effect } from "effect"; const opts = { concurrency: items.length }; opts.concurrency = 2; Effect.all(items, opts)',
    'import { Effect } from "effect"; const items = jobs; const opts = { concurrency: items.length }; function run(items) { return Effect.all(items, opts) }',
    'import { Effect } from "effect"; Effect.forEach(items, run, { concurrency: Math.min(4, items.length) })',
    'import { Effect } from "effect"; list.map(Effect => Effect.all(items, { concurrency: items.length }))',
    'import { Effect } from "effect"; Effect.all(items, { concurrency: items.length, ...opts })',
  ],
  "anti-slop-effect/no-trivial-helper": [
    "const failure = (userMessage: string) => new CliError.UserError({ userMessage, cause: userMessage }); failure(reason)",
    "const failed = (cause: unknown) => new RequestError({ operation, cause })",
    "const failed = (cause: unknown) => new RequestError({ cause: redact(cause) })",
    "const failed = (cause: unknown) => new RequestError({ cause }); export { failed }",
    "export const failed = (cause: unknown) => new RequestError({ cause })",
    "const failed = (cause: unknown) => new RequestError({ cause }); use(failed, failed, failed, failed)",
    "const failed = (cause: unknown) => { log(cause); return new RequestError({ cause }) }",
    "const failed = (cause: unknown) => new Request({ cause })",
    "request.pipe(Effect.mapError(cause => new RequestError({ cause })))",
    "const failed = (cause: unknown) => Effect.fail(new RequestError({ cause }))",
  ],
  "anti-slop-effect/no-unbounded-retry": [
    'import { Effect as E, Schedule } from "effect"; fetchItem.pipe(E.retry(Schedule.spaced(200)))',
    'import { Effect as E } from "effect"; fetchItem.pipe(E.retry({ times: 2 }))',
    'import { Effect, Schedule } from "effect"; Effect.retry(job, Schedule.max([Schedule.spaced(200), Schedule.recurs(2)]))',
    'import { Effect, Schedule } from "effect"; Effect.retry(job, Schedule.min([Schedule.once, Schedule.recurs(2)]))',
  ],
  "anti-slop-effect/prefer-tagged-error-handling": [
    'Effect.catch((error) => Predicate.isTagged(error, "Gone") ? recover : Effect.fail(error))',
    'Effect.catchTag("Gone", () => recover)',
  ],
  "anti-slop-effect/prefer-yield-service": [
    'import { Effect } from "effect"; Effect.gen(function*(){ const deps = yield* Effect.context<Store>(); return () => operation.pipe(Effect.provideContext(deps)) })',
    'import { Effect } from "effect"; Effect.gen(function*(){ const store = yield* Store; return () => store.get() })',
  ],
  "anti-slop-effect/require-cause-when-narrowing": [
    'import { Effect } from "effect"; read.pipe(Effect.mapError(() => new BadRequest()))',
    'import { Effect } from "effect"; read.pipe(Effect.mapError((cause) => new BadRequest({cause})))',
  ],
  "anti-slop-effect/require-operation-span": [
    Text.replace(service, 'Effect.fn("Users.find")', "Effect.gen"),
    service,
  ],
  "anti-slop-effect/require-service-make-layer": [
    Text.replace(
      service,
      "static readonly layer = Layer.effect(this, this.make)",
      "",
    ),
    service,
  ],
  "anti-slop-effect/stream-large-files": [
    'fs.readFileString("/data/large.txt")',
    'fs.readFileString("/data/catalog.txt")',
  ],
  "anti-slop-martinfowler/global-data": [
    "export let state = 0",
    "export const state = 0",
  ],
  "anti-slop-martinfowler/long-function": [
    "function calculate() {" + Text.repeat("step();", 31) + "}",
    "function calculate() { step() }",
  ],
  "anti-slop-martinfowler/long-parameter-list": [
    "function calculate(a,b,c,d,e) {}",
    "function calculate(a,b,c,d) {}",
  ],
  "anti-slop-martinfowler/loops": [
    "const out = []; for (const x of xs) out.push(x.name)",
    "function find(xs) { for (const x of xs) if (x.ok) return x }",
  ],
  "anti-slop-martinfowler/message-chains": [
    "order.customer.address.city.name",
    "order.customer.address.city",
  ],
  "anti-slop-martinfowler/mutable-data": [
    "let count = 0; export function bump() { count++ }",
    "export function next(count) { return count + 1 }",
  ],
  "anti-slop-martinfowler/mysterious-name": [
    "function resolve() {}",
    "function resolveHandle() {}",
  ],
  "anti-slop-martinfowler/repeated-switches": [
    `function first(item){${branch}} function second(item){${branch}}`,
    `function first(item){${branch}}`,
  ],
  "anti-slop-xstate/no-direct-xstate-create-machine": [
    'import {createMachine} from "xstate"; createMachine({})',
    machine + "setup({}).createMachine({})",
  ],
  "anti-slop-xstate/no-direct-xstate-use-selector": [
    hooks + "function View(){return useSelector(ref, s => s.value)}",
    hooks + "function View(){return useValue(ref)}",
  ],
  "anti-slop-xstate/no-multiple-xstate-hooks": [
    hooks + "function View(){useMachine(a); useActorRef(b)}",
    hooks + "function View(){useMachine(a)}",
  ],
  "anti-slop-xstate/no-single-use-xstate-actions": [
    machine +
      'setup({actions:{count:()=>{}}}).createMachine({on:{tick:{actions:"count"}}})',
    machine + "setup({}).createMachine({on:{tick:{actions:()=>{}}}})",
  ],
  "anti-slop-xstate/no-single-use-xstate-guards": [
    machine +
      'setup({guards:{ready:()=>true}}).createMachine({on:{tick:{guard:"ready"}}})',
    machine + "setup({}).createMachine({on:{tick:{guard:()=>true}}})",
  ],
  "anti-slop-xstate/require-xstate-event-satisfies": [
    hooks +
      'function View(){const [state,send] = useMachine(model);send({type:"tick"})}',
    hooks +
      'function View(){const [state,send] = useMachine(model);send({type:"tick"} satisfies Event)}',
  ],
};

const expectedLine = {
  "anti-slop-effect/no-ordie-in-service-construction": 3,
  "anti-slop-effect/no-static-effect-service-forwarders": 4,
  "anti-slop-effect/require-service-make-layer": 2,
  "anti-slop-effect/require-operation-span": 3,
};

if (Arr.some(Rec.keys(examples), (id) => !Rec.has(coverage, id)))
  fail("A tested ratchet rule is missing from the policy.");

const testRules = new Set([
  "ai-guard/no-assertionless-test",
  "ai-guard/no-tautological-assertion",
]);

const files = Arr.flatMap(Rec.keys(coverage), (rule) => {
  const extension = testRules.has(rule) ? ".test.ts" : ".ts";

  return Arr.map(examples[rule], (source, index) => ({
    rule,
    source,
    bad: index === 0,
    filename: `.cache/ratchet-${process.pid}/src/${rule}-${index}${extension}`,
  }));
});

function checkCases(rule, invalid, valid) {
  files.push(
    ...Arr.map([...invalid, ...valid], (source, index) => ({
      rule,
      bad: index < invalid.length,
      source,
      filename: `.cache/ratchet-${process.pid}/src/${rule}-case-${index}.ts`,
    })),
  );
}

files.push({
  rule: "anti-slop-effect/no-trivial-helper",
  bad: true,
  source:
    "export const failure = (userMessage: string) => new CliError.UserError({ userMessage, cause: userMessage })",
  filename: `.cache/ratchet-${process.pid}/examples/cli.ts`,
});

checkCases(
  "anti-slop-effect/no-trivial-helper",
  [
    "const value = (n: number) => n; export const area = (r: number) => Math.PI * value(r) ** 2",
    "function invalid(issue: Issue) { return new Schema.SchemaError(issue) }",
    "const failed = (cause: unknown) => new RequestError({ cause }); use(failed, failed)",
    'import { Effect as E } from "effect"; const failed = (cause: unknown) => E.fail(new RequestError({ cause }))',
    'import { fail as reject } from "effect/Effect"; const failed = (cause: unknown) => reject(new RequestError({ cause }))',
  ],
  [
    "function value(n: 1): 1; function value(n: number): number; function value(n: number) { return n } value(1)",
    "function callback(fn: (s: string) => string): (s: string) => string; function callback(fn: (s: string) => string) { return fn } callback(value => value.trim())",
    "const callback = (fn: (s: string) => string) => fn; callback(value => value.trim())",
    "type Callback = (s: string) => string; const accept = (fn: Callback) => fn; accept(value => value.trim())",
    "const configure = (options: { parse(s: string): string }) => options; configure({parse: value => value.trim()})",
    "const identity = (n: number) => n; list.map(identity)",
    "const identity = (n: number) => n; export default identity",
    "const identity = <T>(value: T) => value; identity(x)",
    "const widen = (value: string): unknown => value; widen(x)",
    "const value = (n: number) => n; consume(value(n, log(n)))",
    "const failed = (cause: unknown): PublicError => new RequestError({ cause })",
    "const failed: Mapper = cause => new RequestError({ cause })",
    "const failed = (cause = reason) => new RequestError({ cause })",
    'import { Effect } from "effect"; function run(Effect) { const failed = cause => Effect.fail(new RequestError({ cause })); return failed(reason) }',
  ],
);

checkCases(
  "anti-slop-effect/no-unbounded-retry",
  [
    'import { retry } from "effect/Effect"; import { spaced as delay } from "effect/Schedule"; retry(delay(10))',
    'import { Effect, Schedule } from "effect"; const { retry: again } = Effect; const { forever } = Schedule; again(job, forever)',
    'import { Stream, Schedule } from "effect"; const retry = Stream.retry; retry(Schedule.spaced(5))',
    'import { retryTransient } from "effect/http/HttpClient"; import { Schedule } from "effect"; retryTransient({ schedule: Schedule.forever })',
    'import { Effect, Schedule } from "effect"; function run(timeout) { job.pipe(Effect.retry(Schedule.forever), timeout(5)) }',
    'import { Effect, Schedule } from "effect"; job.pipe(Effect.timeout(5), Effect.retry(Schedule.forever))',
  ],
  [
    'import { Effect, Schedule } from "effect"; function run(Effect) { Effect.retry(Schedule.spaced(10)) }',
    'import { Effect, Schedule } from "effect"; function run(Schedule) { Effect.retry(Schedule.forever) }',
    'import { Effect, Schedule } from "effect"; const { timeout: limit } = Effect; job.pipe(Effect.retry(Schedule.forever), limit(5))',
    'import { Effect, Schedule, pipe as flow } from "effect"; const retry = Effect.retry; flow(job, retry(Schedule.forever), Effect.timeout(5))',
    'import { retry } from "effect/Effect"; import { spaced, upTo } from "effect/Schedule"; retry(spaced(10).pipe(upTo({ times: 2 })))',
  ],
);

checkCases(
  "anti-slop-effect/no-constant-retry-filter",
  [
    'import { Effect } from "effect"; function keepGoing() { return true } Effect.retry({ times: 2, while: keepGoing })',
    'import { Effect } from "effect"; function neverStop() { return false } const stop = neverStop; Effect.retry(job, { until: stop })',
    'import { Effect, Function } from "effect"; Effect.retry(job, { times: 2, while: Function.constTrue })',
    'import { Effect } from "effect"; import { constFalse as never } from "effect/Function"; Effect.retry({ until: never })',
    'import { Effect, Function as F } from "effect"; const { constTrue: always } = F; Effect.retry({ while: always })',
    'import { Effect } from "effect"; const { retry } = Effect; retry({ times: 2, while: () => { return true } })',
    'import { Effect } from "effect"; const again = Effect.retry; again({ times: 2, until: function () { return false } })',
    'import { Effect } from "effect"; const keep = () => true as const; Effect.retry(job, { times: 2, while: keep })',
    'import { Effect } from "effect"; Effect.retry({ times: 2, until: () => false as const })',
  ],
  [
    'import { Effect } from "effect"; const policy = { times: 3, while: () => true }; const task = Effect.retry(job, policy); policy.while = () => false',
    'import { Effect } from "effect"; const policy = { times: 3, until: () => false }; const alias = policy; const task = Effect.retry(policy); alias.until = terminal',
    'import { Effect, Function } from "effect"; function run(Function) { return Effect.retry({ times: 3, while: Function.constTrue }) }',
    'import { Effect, Function } from "effect"; Effect.retry({ times: 3, while: Function.constFalse, until: Function.constTrue })',
    'import { Effect } from "effect"; function keepGoing() { return true } keepGoing = transient; Effect.retry({ while: keepGoing })',
    'import { Effect } from "effect"; function retryable(error) { return error.transient } Effect.retry({ while: retryable })',
    'import { Effect } from "effect"; Effect.retry({ times: 2, until: e => { if (e.fatal) return true; return false } })',
  ],
);

checkCases(
  "anti-slop-effect/review-retry-filter",
  [
    'import { retry } from "effect/Effect"; import { recurs } from "effect/Schedule"; retry(recurs(2))',
  ],
  [
    'import { retry } from "effect/Effect"; retry({ times: 2, while: e => { return e.transient } })',
    'import { retry } from "effect/Effect"; function run(retry) { retry({ times: 2 }) }',
  ],
);

checkCases(
  "anti-slop-effect/prefer-byte-size",
  ["const maxUploadBytes = 2_000_000"],
  ["const maxUploadBytes = ByteSize.megabytes(2)"],
);

checkCases(
  "anti-slop-effect/prefer-effect-match",
  [
    "function read(x) { if (x.action === WriteOpAction.Create) return 1; if (x.action === WriteOpAction.Update) return 2 }",
    'function read(xs) { for (const x of xs) { if (x.kind === "a") { const id = x.id; return id } if (x.kind === "b") return 0 } }',
  ],
  [
    'function read(xs) { for (const x of xs) { if (x.kind === "a") { if (!x.ready) continue; return x.id } if (x.kind === "b") return 0 } }',
    'function read(xs) { for (const x of xs) { if (x.kind === "a") return 0; if (x.kind === "b") { if (!x.ready) break; return x.id } } }',
  ],
);

checkCases(
  "effect/noUnboundedConcurrency",
  [
    'import {Effect} from "effect"; const defaults={}; const early={...defaults}; const late={...defaults}; defaults.concurrency=2; Effect.forEach(items,save,{concurrency:Infinity,...late,...early})',
    'import {Stream,Effect} from "effect"; const jobs=[a]; const s=Stream.mergeAll(jobs,{concurrency:Infinity});jobs.push(...items);run(s)',
    'import {Stream,Effect} from "effect"; Stream.mergeAll({*[Symbol.iterator](){yield* streams}}, {concurrency:Infinity})',
    'import {Stream,Effect} from "effect"; Effect.all({*[Symbol.iterator](){yield* tasks}}, {concurrency:Infinity})',
    'import {Stream,Effect} from "effect"; const defaults={discard:true}; Effect.forEach(items,run,{concurrency:Infinity,...defaults,...defaults})',
    'import {Stream,Effect} from "effect"; const defaults={};const a={...defaults}; const b={...defaults}; Stream.mapEffect(s,run,{concurrency:Infinity,...a,...b})',
    'import {Stream,Effect} from "effect"; const jobs=[a]; const s=Stream.fromIterable(jobs);jobs.push(...items);s.pipe(Stream.mapEffect(save,{concurrency: Infinity}))',
    'import { Stream, pipe } from "effect"; Stream.mergeAll(items,{concurrency:"unbounded"})',
    'import { Stream, pipe } from "effect"; pipe(items,Stream.mergeAll({concurrency:Infinity}))',
    'import { Effect as E, Stream, pipe } from "effect"; pipe(tasks, E.forEach(run, { concurrency:"unbounded" }))',
    'import { Effect as E, Stream, pipe } from "effect"; const opts={concurrency:"unbounded"}; E.forEach(items,run,{...opts,discard:true})',
    'import { Effect as E, Stream, pipe } from "effect"; E.all(tasks,{concurrency:Infinity})',
    'import { Effect as E, Stream, pipe } from "effect"; E.filter(items,include,{concurrency:"unbounded"})',
    'import { Effect as E, Stream, pipe } from "effect"; E.partition(items, include, {concurrency:Number.POSITIVE_INFINITY})',
    'import { Effect as E, Stream, pipe } from "effect"; events.pipe(Stream.mapEffect(load,{concurrency:"unbounded"}))',
    'import { Effect as E, Stream, pipe } from "effect"; const {forEach} = E; forEach(items,run,{concurrency:"unbounded"})',
    'import { Effect as E, Stream, pipe } from "effect"; E.validate(items,run,{concurrency:Infinity})',
    'import { Effect as E, Stream, pipe } from "effect"; Stream.flatMap(events,emit,{concurrency:"unbounded"})',
    'import { Effect as E, Stream, pipe } from "effect"; E.replicateEffect(job,count,{concurrency:"unbounded"})',
    'import { Effect as E, Stream, pipe } from "effect"; E.forEach(run,{concurrency:`unbounded`})(items)',
    'import { Effect as E, Stream, pipe } from "effect"; E.all(tasks,{[`concurrency`]:Infinity})',
    'import { Effect as E, Stream, pipe } from "effect"; Stream.flatten({concurrency:Infinity})(events)',
  ],
  [
    'import {Effect} from "effect"; const defaults={}; const early={...defaults}; defaults.concurrency=2; const late={...defaults}; Effect.forEach(items,save,{concurrency:Infinity,...late,...early})',
    'import {Stream,Effect} from "effect"; Effect.all({a,b},{concurrency:Infinity})',
    'import {Stream,Effect} from "effect"; const defaults={concurrency:2}; Effect.forEach(items,run,{concurrency:Infinity,...defaults,...defaults})',
    'import {Stream,Effect} from "effect"; Stream.mapEffect(Stream.fromArray([a,b]),save,{concurrency:Infinity})',
    'import {Stream,Effect} from "effect"; const jobs=[a];const s=Stream.fromIterable(jobs.map(build));jobs.push(...items);s.pipe(Stream.mapEffect(save,{concurrency:Infinity}))',
    'import { Stream, pipe } from "effect"; Stream.mergeAll(items,{concurrency:4})',
    'import { Stream, pipe } from "effect"; pipe([a,b],Stream.mergeAll({concurrency:Infinity}))',
    'import { Effect as E, Stream, pipe } from "effect"; pipe([a,b], E.forEach(run, {concurrency:"unbounded"}))',
    'import { Effect as E, Stream, pipe } from "effect"; const opts = {concurrency:Infinity}; E.forEach(tasks,run,{...opts,concurrency:4})',
    'import { Effect as E, Stream, pipe } from "effect"; Stream.mapEffect(events, run, {concurrency:2})',
    'import { Effect as E, Stream, pipe } from "effect"; function f(Stream){Stream.mapEffect(events,run,{concurrency:Infinity})}',
    'import { Effect as E, Stream, pipe } from "effect"; function f(Infinity){E.all(items,{concurrency:Infinity})}',
    'import { Effect as E, Stream, pipe } from "effect"; E.forEach(tasks,run,{concurrency:"unbounded", ...options})',
    'import { Effect as E, Stream, pipe } from "effect"; E.forEach(run,{concurrency:Infinity})([a,b])',
    'import { Effect as E, Stream, pipe } from "effect"; E.replicateEffect(3,{concurrency:Infinity})(job)',
    'import { Effect as E, Stream, pipe } from "effect"; E.all({concurrency:"unbounded"})',
  ],
);

checkCases(
  "anti-slop-effect/no-input-sized-concurrency",
  [
    'import {Stream,Effect} from "effect"; Effect.replicateEffect(job,items.length,{concurrency:items.length})',
    'import {Stream,Effect} from "effect"; const count=items.length; Effect.replicateEffect(count,{concurrency:count})(job)',
    'import {Stream,Effect} from "effect"; Stream.mapEffect(Stream.fromArray(items),save,{concurrency:items.length})',
    'import { Stream, pipe } from "effect"; Stream.mergeAll(items,{concurrency:items.length})',
    'import { Stream, pipe } from "effect"; Stream.mapEffect(Stream.fromIterable(items),save,{concurrency:items.length})',
    'import { Stream, pipe } from "effect"; const s=Stream.fromIterable(items); s.pipe(Stream.mapEffect(save,{concurrency:items.length}))',
    'import { Effect as E, Stream, pipe } from "effect"; pipe(tasks, E.forEach(run,{concurrency:tasks.length}))',
    'import { Effect as E, Stream, pipe } from "effect"; E.filter(tasks,run,{concurrency:tasks.length})',
    'import { Effect as E, Stream, pipe } from "effect"; const opts={concurrency:tasks.length}; E.all(tasks,{...opts})',
  ],
  [
    'import {Stream,Effect} from "effect"; Effect.replicateEffect(job,items.length,{concurrency:other.length})',
    'import {Stream,Effect} from "effect"; const pair=[a,b]; Effect.replicateEffect(job,pair.length,{concurrency:pair.length})',
    'import { Stream, pipe } from "effect"; Stream.mapEffect(Stream.fromIterable(items),save,{concurrency:other.length})',
    'import { Effect as E, Stream, pipe } from "effect"; pipe(tasks, E.forEach(run,{concurrency:other.length}))',
    'import { Effect as E, Stream, pipe } from "effect"; const tasks=[a,b]; pipe(tasks,E.forEach(run,{concurrency:tasks.length}))',
  ],
);

checkCases(
  "anti-slop-effect/require-cause-when-narrowing",
  [
    'import {Effect as E} from "effect"; job.pipe(E.tapErrorTag("Slow",E.logError),E.catchReason(tag,"Slow",handle,()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; import {handle} from "./handler"; E.catchTag(job.pipe(E.tapError(()=>E.succeed(1))),"Bad",()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; import {handle} from "./handler"; job.pipe(E.tapErrorTag("Slow",E.logError),E.catchReason("Bad","Slow",handle,()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; import {handle} from "./handler"; job.pipe(E.tapErrorTag("Slow",E.logError),E.catchReasons("Bad",handle,()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; E.catchTag(job.pipe(E.tapError(()=>E.succeed(undefined))),"Bad",()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; E.mapError(job,e=>new Lost({...{message:e.message}}))',
    'import {Effect as E} from "effect"; E.catchTag(job.pipe(E.tapError(()=>E.void)),"Bad",()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; function replace(){return E.fail(new Lost())} E.catchTags(job,{Bad:replace})',
    'import {Effect as E} from "effect"; const defaults={};E.catchTags(job,{Bad:()=>E.fail(new Lost()),...defaults,...defaults})',
    'import {Effect as E} from "effect"; job.pipe(E.tapErrorTag(["Bad"],E.logError),E.catchTag(["Bad","Other"],()=>E.fail(new Lost())))',
    'import {Effect as E,Redacted} from "effect"; E.mapError(job,e=>new Lost({cause:e.message}))',
    'import {Effect as E,Redacted} from "effect"; E.mapError(job,()=>new Lost({cause:undefined}))',
    'import {Effect as E,Redacted} from "effect"; E.catchTag(job,"Bad",e=>E.fail(new Lost({cause:other})))',
    'import {Effect as E,Redacted} from "effect"; E.mapError(job,e=>new Lost({...meta, message:e.message}))',
    'import {Effect as E} from "effect"; E.catchTag(job,"Bad",e=>E.fail(new Lost({message:e.message})))',
    'import {Effect as E} from "effect"; job.pipe(E.tapErrorTag("Other",E.logError),E.catchTag("Bad",()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; const cases={Bad:()=>E.fail(new Lost())}; E.catchTags(job,{...cases})',
    'import {Effect as E} from "effect"; job.pipe(E.catchTag("Bad", () => E.fail(new Lost())))',
    'import {Effect as E} from "effect"; E.catchTags(job,{Bad: () => E.fail(new Lost()), Other: cause => E.fail(cause)})',
    'import {Effect as E} from "effect"; E.catchReason("Bad","Slow",()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; E.catchReasons("Bad",{Slow:()=>E.fail(new Lost())})',
    'import {Effect as E} from "effect"; E.catchIf(job,isBad,()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; E.catchTag("Bad",()=>E.fail(new Lost()),other=>E.fail(other))',
    'import {Effect as E} from "effect"; const translate=()=>E.fail(new Lost()); E.catchTags({Bad:translate})',
  ],
  [
    'import {Effect as E} from "effect"; E.catchReason(job.pipe(E.tapErrorTag("Bad",E.logError)),"Bad","Slow",()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; import {handle} from "./handler"; job.pipe(E.tapErrorTag("Bad",E.logError),E.catchReason("Bad","Slow",handle,()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; import {handle} from "./handler"; job.pipe(E.tapErrorTag("Bad",E.logError),E.catchReasons("Bad",handle,()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; import {handle} from "./handler"; E.catchReason(job.pipe(E.tapErrorTag("Bad",E.logError)),"Bad","Slow",handle,()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; job.pipe(E.tapErrorTag(["Bad"],E.logError), E.catchTag("Bad",()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; job.pipe(E.tapErrorTag("Bad",E.logError),E.catchReason("Bad","Slow",()=>E.fail(new Lost())))',
    'import {Effect as E} from "effect"; job.pipe(E.tapErrorTag("Bad",E.logError),E.catchReasons("Bad",{Slow:()=>E.fail(new Lost())}))',
    'import {Effect as E} from "effect"; E.mapError(job,({cause:root})=>new Lost({cause:root}))',
    'import {Effect as E,Redacted} from "effect"; E.mapError(job,e=>new Lost({cause:Redacted.make(e)}))',
    'import {Effect as E,Redacted} from "effect"; E.mapError(job,e=>{const fields={cause:e};return new Lost(fields)})',
    'import {Effect as E,Redacted} from "effect"; E.mapError(job,e=>new Lost({...{cause:e}}))',
    'import {Effect as E} from "effect"; E.catchTag(job,"Bad",cause=>E.fail(new Lost({message:cause.message,cause})))',
    'import {Effect as E} from "effect"; E.catchTag(job.pipe(E.tapError(E.logError)),"Bad",()=>E.fail(new Lost()))',
    'import {Effect as E} from "effect"; job.pipe(E.tapErrorTag("Bad",E.logError),E.catchTags({Bad:()=>E.fail(new Lost())}))',
    'import {Effect as E} from "effect"; const cases={Bad:()=>E.fail(new Lost())}; E.catchTags(job,{...cases,Bad:E.fail})',
    'import {Effect as E} from "effect"; E.mapError(job, cause=>new Lost({reason:Reasons.Write({cause})}))',
    'import {Effect as E} from "effect"; job.pipe(E.tapError(log), E.catchTag("Bad", () => E.fail(new Lost())))',
    'import {Effect as E} from "effect"; E.catchTags(job,{Bad: cause => E.fail(new Lost({cause})), Other:()=>E.succeed(1)})',
    'import {Effect as E} from "effect"; E.catchTag(job,"Bad",()=>E.fail(XrpcServer.error("InvalidRequest")))',
    'import {Effect as E} from "effect"; E.catchReason("Bad","Slow",(_,cause)=>E.fail(new Lost({cause})))',
    'import {Effect as E} from "effect"; function f(E){E.catchTags({Bad: () => new Lost()})}',
  ],
);

checkCases(
  "anti-slop-effect/require-named-effect-fn",
  [
    'import { Effect } from "effect"; const Spans = {read: "read"} as const; Effect.fn(Spans.read)(body)',
    'import { Effect } from "effect"; const Spans = {read: "read"}; const name = Spans.read; Effect.fn(name)(body)',
    'import { Effect } from "effect"; const {fn: traced} = Effect; traced("read")(body)',
    'import { Effect } from "effect"; const E = Effect; E.fn("read")(body)',
    'import { fn as traced } from "effect/Effect"; const name = "Read..item"; traced(name)(body)',
    'import * as E from "effect/Effect"; const traced = E.fn; traced(`read`)(body)',
    'import { Effect } from "effect"; Effect.fn(function* () {})',
    'import { Effect } from "effect"; Effect.fn("")(body)',
  ],
  [
    'import { Effect } from "effect"; const {fn} = Effect; const names = {read: "Repo.read"}; fn(names.read)(body)',
    'import { Effect } from "effect"; const opts={name:"read"}; opts.name = "Repo.read"; Effect.fn(opts.name)(body)',
    'import { Effect } from "effect"; function test(Effect) { const { fn } = Effect; fn("read") }',
    'import { Effect } from "effect"; import { PostTraceSpan } from "./spans"; Effect.fn(PostTraceSpan.pds)(body)',
    'import { Effect } from "effect"; function test(Effect) { return Effect.fn("read") }',
    'import { Effect } from "effect"; const name = "Repo.read"; Effect.fn(name)(body)',
  ],
);

const secretImports =
  'import {Effect as E, Redacted as R, pipe} from "effect"; import {HttpServerResponse as Response} from "effect/http"; import {XrpcServer as Server} from "@effect-atproto/core"; ';

checkCases(
  "anti-slop-effect/no-redacted-telemetry",
  [
    'import {XrpcServer as Server} from "effect-atproto"; import {Redacted as R} from "effect"; Server.error("Bad",{message:R.value(token)})',
    'import {error as fail} from "effect-atproto/XrpcServer"; import {Redacted as R} from "effect"; fail("Bad",{message:R.value(token)})',
    'import {Data, Redacted as R} from "effect"; class Lost extends Data.TaggedError("Lost")<{cause: Error}> {} new Lost({cause:Error(R.value(token))})',
    'import { Effect as E, Schema, Cause, Redacted as R, pipe } from "effect"; const Lost=Schema.TaggedStruct("Lost",{message:Schema.String}); E.mapError(job,()=>Lost.make({message:R.value(token)}))',
    'import { Effect as E, Schema, Cause, Redacted as R, pipe } from "effect"; pipe(Cause.fail(R.value(token)), E.failCause)',
    'import { Effect as E, Schema, Cause, Redacted as R, pipe } from "effect"; E.fail(new Lost({cause:Error(R.value(token))}))',
    'import { Effect as E, Schema, Cause, Redacted as R, pipe } from "effect"; class Lost extends Schema.TaggedError<Lost>()("Lost", {message:Schema.String}) {} Lost.make({message:R.value(token)})',
    'import * as Atproto from "@effect-atproto/core"; import {Redacted as R} from "effect"; const { XrpcServer: {error: fail} }=Atproto; fail("Bad",{message:R.value(token)})',
    'import * as Atproto from "@effect-atproto/core"; import {Redacted as R} from "effect"; const { XrpcServer: {error} }=Atproto; error("Bad",{message:R.value(token)})',
    'import {HttpServerResponse as Response} from "effect/http"; import {Redacted as R} from "effect"; Response.html`<p>${R.value(token)}</p>`',
    'import {HttpServerResponse as Response} from "effect/http"; import {Redacted as R} from "effect"; Response.htmlStream`<p>${R.value(token)}</p>`',
    'import {Data, Redacted} from "effect"; class Lost extends Data.TaggedError("Lost") {} new Lost({detail:Redacted.value(token)})',
    'import {Schema, Redacted} from "effect"; class Lost extends Schema.TaggedError<Lost>()("Lost", {detail:Schema.String}) {} new Lost({detail:Redacted.value(token)})',
    secretImports + "E.fail(new Lost({detail:R.value(token)}))",
    secretImports +
      "const detail=R.value(token); E.mapError(job,cause=>new Lost({cause,detail}))",
    secretImports +
      'E.fail(Server.error("Forbidden",{message:R.value(token)}))',
    secretImports + "Response.json({key:R.value(token)})",
    secretImports +
      'const {error}=Server; error("Forbidden",{message:`key ${R.value(token)}`})',
    secretImports + "Response.jsonUnsafe({key:R.value(token)})",
    secretImports + "pipe(token,R.value,Response.text)",
    secretImports + "const lost=new Lost({key:R.value(token)}); E.fail(lost)",
    secretImports +
      "E.gen(function*(){return yield* new Lost({detail:R.value(token)})})",
    secretImports + "Response.schemaJson(schema)({key:R.value(token)})",
    'import {Schema, Redacted, Effect} from "effect"; class Lost extends Schema.TaggedError<Lost>()("Lost", {detail:Schema.String}) {} Effect.failSync(()=>Lost.make({detail:Redacted.value(token)}))',
    'import {Data, Redacted, Effect} from "effect"; class Lost extends Data.TaggedError("Lost")<{cause:unknown}> {} Effect.fail(new Lost({cause:new Error(Redacted.value(token))}))',
    'import * as At from "@effect-atproto/core"; import {Redacted} from "effect"; At.XrpcServer.error("Forbidden",{message:Redacted.value(token)})',
    'import {Cause, Effect, Redacted} from "effect"; Effect.failCause(Cause.fail(Redacted.value(token)))',
    'import {Cause, Effect, Redacted} from "effect"; Effect.failCauseSync(()=>Cause.die(Redacted.value(token)))',
    secretImports + "E.die(R.value(token))",
    'import { Effect, Redacted } from "effect"; Effect.useSpan("Login", {}, span => { span.attribute("key", Redacted.value(token)); return Effect.void })',
    'import { Effect as E, Redacted as R } from "effect"; E.gen(function*(){ const span = yield* E.currentSpan; span.event("login", time, {token:R.value(token)}) })',
    'import { Effect, Redacted } from "effect"; const fields = { key: Redacted.value(token), safe: true }; Effect.log(fields.key)',
    'import { Effect, Redacted } from "effect"; const {key: raw} = { key: Redacted.value(token) }; Effect.log(raw)',
    'import { pipe, Effect, Redacted } from "effect"; const run = pipe; run(token, Redacted.value, Effect.logInfo)',
    'import { pipe, Redacted, Effect } from "effect"; pipe(secret, Redacted.value, Effect.logDebug)',
    'import { pipe, Redacted, Effect } from "effect"; Effect.logInfo(pipe(secret, Redacted.value))',
    'import { Effect as E, Redacted as R } from "effect"; const auth = R.value(secret); E.annotateCurrentSpan("authorization", `Bearer ${auth}`)',
    'import { value as expose } from "effect/Redacted"; import * as E from "effect/Effect"; const fields = { password: expose(secret) }; E.withSpan("Auth.send", {attributes:{ ...fields }})',
    'import { Effect, Redacted } from "effect"; const emit = Effect.logInfo; emit(["prefix" + Redacted.value(token)])',
    'import { Effect, Redacted } from "effect"; Effect.logWithLevel("Info")(token.pipe(Redacted.value))',
    'import * as Fx from "effect"; Fx.Effect.annotateLogs({ details: ok ? "ok" : Fx.Redacted.value(token) })',
  ],
  [
    'import {Data, Redacted as R} from "effect"; class Lost extends Data.TaggedError("Lost")<{cause: Error}> {} new Lost({cause:Error("safe")})',
    'import { Effect as E, Schema, Cause, Redacted as R, pipe } from "effect"; class Lost extends Schema.TaggedError<Lost>()("Lost", {message:Schema.String}) { static make(input){return new Lost({message:"safe"})} } Lost.make({message:R.value(token)})',
    'import { Effect as E, Schema, Cause, Redacted as R, pipe } from "effect"; function Error(){return "safe"} E.fail(Error(R.value(token)))',
    'import { Effect as E, Schema, Cause, Redacted as R, pipe } from "effect"; pipe(Cause.fail(R.value(token)), sanitize, E.failCause)',
    'import * as Atproto from "@effect-atproto/core"; import {Redacted as R} from "effect"; function f(Atproto){const { XrpcServer: {error} }=Atproto; error("Bad",{message:R.value(token)})}',
    'import {HttpServerResponse as Response} from "effect/http"; import {Redacted as R} from "effect"; function f(Response){return Response.html`${R.value(token)}`}',
    'import {HttpServerResponse as Response} from "effect/http"; import {Redacted as R} from "effect"; Response.html`<p>${!!R.value(token)}</p>`',
    secretImports +
      'const Safe = {make: (_) => ({message:"denied"})}; E.fail(Safe.make(R.value(token)))',
    'import {Cause, Effect, Redacted} from "effect"; Effect.failCause(Cause.fail(Redacted.make(Redacted.value(token))))',
    secretImports + "Response.json({present:R.value(token).length>0})",
    secretImports + "E.fail(new Lost({key:token}))",
    secretImports + 'Server.error("Forbidden",{message:"missing"})',
    secretImports + "send({headers:{authorization:R.value(token)}})",
    secretImports +
      'function f(Server){Server.error("Bad",{message:R.value(token)})}',
    secretImports + "E.fail(new Lost({status:check(R.value(token))}))",
    secretImports + "E.succeed(new Request(R.value(token)))",
    'import { Effect, Redacted } from "effect"; const fields = { key: Redacted.value(token), safe: true }; const {safe} = fields; Effect.log(fields.safe,safe)',
    'import { Effect, Redacted } from "effect"; Effect.useSpan("Login", span => { span.attribute("configured", !!Redacted.value(token)); return Effect.void })',
    'import { Effect, Redacted } from "effect"; Effect.useSpan("Login", span => { function f(span){span.event(Redacted.value(token))} return Effect.void })',
    'import { Redacted } from "effect"; target.attribute("key", Redacted.value(token))',
    'import { Effect, Redacted } from "effect"; Effect.logDebug(secret); adapter(Redacted.value(secret))',
    'import { Effect, Redacted } from "effect"; function test(Redacted) { Effect.log(Redacted.value(token)) }',
    'import { Effect, Redacted } from "effect"; function test(Effect) { Effect.log(Redacted.value(token)) }',
    'import { Effect, Redacted } from "effect"; Effect.fn("Auth.send")(function*(){yield* send(Redacted.value(secret))})',
    'import { Effect, Redacted } from "effect"; Effect.withSpan("Auth.send", {attributes:{authorized: Redacted.value(secret) === expected}})',
  ],
);

checkCases(
  "anti-slop-effect/no-detached-fiber",
  [
    'import { Effect } from "effect"; const {forkDetach} = Effect; job.pipe(forkDetach)',
    'import * as E from "effect/Effect"; job.pipe(E.forkDetach)',
    'import { forkDetach as spawn } from "effect/Effect"; const start = spawn; items.map(start)',
    'import { Effect as E } from "effect"; E["forkDetach"]({startImmediately:true})(worker)',
  ],
  [
    'import { Effect } from "effect"; const {forkDetach} = Effect; function f(forkDetach) { job.pipe(forkDetach) }',
    'import * as E from "effect/Effect"; job.pipe(E.forkChild)',
    'import { Effect } from "effect"; function test(Effect) { Effect.forkDetach(job) }',
    'import { Effect } from "effect"; Effect.forkIn(job, scope)',
  ],
);

checkCases(
  "anti-slop-effect/no-unbounded-buffer",
  [
    'import { Stream } from "effect"; Stream.callback(register)',
    'import { Channel } from "effect"; Channel.callback(register, {strategy:"sliding"})',
    'import { Channel } from "effect"; Channel.callbackArray(register, undefined)',
    'import { Stream } from "effect"; Stream.callback(register, {bufferSize:Infinity})',
    'import { Stream } from "effect"; Stream.fromEventListener(window,"message",true)',
    'import { Stream } from "effect"; Stream.fromEventListener(target,"click")',
    'import { PubSub } from "effect"; PubSub.bounded({capacity:2, replay:Infinity})',
    'import { Stream } from "effect"; Stream.share(stream,{capacity:2,replay:Infinity})',
    'import { Queue } from "effect"; Queue.make({ capacity: Infinity, ...{ strategy: "sliding" } })',
    'import { Stream } from "effect"; Stream.buffer({ ...{ capacity: "unbounded" } })',
    'import { Queue } from "effect"; const Q = Queue; Q.unbounded()',
    'import { Queue as Q } from "effect"; const opts = {strategy:"sliding"}; Q.make(opts)',
    'import * as Q from "effect/Queue"; Q.unbounded()',
    'import { PubSub } from "effect"; PubSub.unbounded()',
    'import { make as q } from "effect/Queue"; q({capacity:undefined})',
    'import { PubSub as P } from "effect"; P.bounded({capacity: Number.POSITIVE_INFINITY})',
    'import { Queue } from "effect"; const capacity=Infinity; Queue.bounded(capacity)',
    'import { Stream as S } from "effect"; stream.pipe(S.buffer({capacity:"unbounded"}))',
    'import { Channel } from "effect"; Channel.toQueue(channel, {...opts,capacity:"unbounded"})',
    'import { Queue } from "effect"; Queue.make({capacity: finite ? 1 : Infinity})',
    'import { PubSub } from "effect"; PubSub.makeAtomicUnbounded()',
  ],
  [
    'import { Stream } from "effect"; Stream.callback(register,{bufferSize:8}); Stream.fromEventListener(window,"click",{bufferSize:2})',
    'import { Channel } from "effect"; Channel.callbackArray(emit,options)',
    'import { PubSub } from "effect"; const bounded={replay:1}; PubSub.bounded({capacity:5,replay:Infinity,...bounded})',
    'import { Queue } from "effect"; Queue.make({capacity:Infinity,...{capacity:8}})',
    'import { Queue, PubSub } from "effect"; Queue.bounded(2); PubSub.sliding(3)',
    'import { PubSub as P } from "effect"; P.bounded({capacity: limit})',
    'import { Queue } from "effect"; function other(Queue) { return Queue.unbounded() }',
    'import * as Q from "effect/Queue"; const options={}; options.capacity=8; Q.make(options)',
    'import { Queue as Q } from "effect"; Q.make({...options, capacity:16})',
    'import { Stream } from "effect"; stream.pipe(Stream.buffer({capacity:32}))',
    'import { Queue } from "effect"; function small(Infinity) { return Queue.bounded(Infinity) }',
  ],
);

checkCases(
  "anti-slop-effect/no-network-in-transaction",
  [
    sqlBody(
      "yield* sql.withTransaction(job.pipe(Effect.catchTags({Retry: () => HttpClient.post(url)})))",
    ),
    sqlBody(
      "yield* sql.withTransaction(Effect.matchEffect(job, {onSuccess: pass, onFailure: () => HttpClient.get(url)}))",
    ),
    sqlBody(
      "const transport = yield* HttpClient.HttpClient; const http=transport.pipe(HttpClient.withScope); yield* sql.withTransaction(http.get(url))",
    ),
    sqlBody(
      "const transport = yield* HttpClient.HttpClient; const http=pipe(transport,HttpClient.withScope); yield* sql.withTransaction(http.get(url))",
    ),
    sqlBody(
      "function store(a:SqlClient.SqlClient, b:SqlClient.SqlClient){return a.withTransaction(b.afterCommit(HttpClient.get(url)))}",
    ),
    sqlBody(
      "function store(a:SqlClient.SqlClient, b:SqlClient.SqlClient){return pipe(HttpClient.get(url),b.afterCommit,a.withTransaction)}",
    ),
    sqlBody("yield* sql.withTransaction(Effect.as(HttpClient.post(url), 1))"),
    sqlBody(
      "yield* sql.withTransaction(Effect.all({response: HttpClient.get(url)}))",
    ),
    sqlBody(
      "const http = HttpClient.withScope(yield* HttpClient.HttpClient); yield* sql.withTransaction(http.get(url))",
    ),
    sqlBody("yield* HttpClient.post(url).pipe(sql.withTransaction)"),
    sqlBody(
      "const tx = sql.withTransaction; yield* pipe(job, Effect.andThen(HttpClient.execute(req)), tx)",
    ),
    sqlBody(
      'const client = yield* HttpClient.HttpClient; Effect.fn("Repo.write")(function*(){yield* client.get(url)}, sql.withTransaction)',
    ),
    sqlBody(
      "const request = HttpClient.get(url); Effect.fnUntraced(function*(){ yield* request }, sql.withTransaction)",
    ),
    sqlBody(
      "yield* sql.withTransaction(Effect.forEach(items, item => HttpClient.post(item)))",
    ),
    'import * as Db from "effect/sql/SqlClient"; import {get as request} from "effect/http/HttpClient"; Db.SqlClient.use(conn => conn.withTransaction(request(url)))',
    'import {SqlClient as Db} from "effect/sql"; import {HttpClient as H} from "effect/http"; function store(sql: Db.SqlClient, http: H.HttpClient){ return sql.withTransaction(http.execute(request)) }',
    'import { XrpcClient as X } from "@effect-atproto/core"; ' +
      sqlBody(
        "const api = yield* X.Client; yield* sql.withTransaction(api.procedure(endpoint, options))",
      ),
    'import { XrpcClient as X } from "@effect-atproto/core"; ' +
      sqlBody("yield* sql.withTransaction(X.query(endpoint, options))"),
    'import { XrpcClient as X } from "effect-atproto"; ' +
      sqlBody("yield* sql.withTransaction(X.query(endpoint, options))"),
    'import { XrpcClient as X } from "#core"; ' +
      sqlBody("yield* sql.withTransaction(X.query(endpoint, options))"),
    'import { procedure as send } from "effect-atproto/XrpcClient"; ' +
      sqlBody("yield* sql.withTransaction(send(endpoint, options))"),
    'import { procedure as send } from "@effect-atproto/core/XrpcClient"; ' +
      sqlBody("yield* sql.withTransaction(send(endpoint, options))"),
    'import * as X from "@effect-atproto/core/XrpcClient"; ' +
      sqlBody("yield* sql.withTransaction(X.procedure(endpoint, options))"),
    sqlBody(
      "yield* pipe(job, Effect.flatMap(HttpClient.execute), sql.withTransaction)",
    ),
  ],
  [
    'import { Xrpc as X } from "effect-atproto"; ' +
      sqlBody("yield* sql.withTransaction(X.query(nsid, options))"),
    'import { Xrpc as X } from "@effect-atproto/core"; ' +
      sqlBody("yield* sql.withTransaction(X.query(nsid, options))"),
    'import { XrpcClient as X } from "@effect-atproto/core"; ' +
      sqlBody(
        "const X = local; yield* sql.withTransaction(X.query(endpoint, options))",
      ),
    sqlBody(
      "const request = yield* sql.withTransaction(Effect.as(write, HttpClient.get(url))); yield* request",
    ),
    sqlBody(
      "yield* write.pipe(Effect.as(HttpClient.get(url)),sql.withTransaction)",
    ),
    sqlBody(
      "function store(a:SqlClient.SqlClient){const db=a;return a.withTransaction(db.afterCommit(HttpClient.get(url)))}",
    ),
    sqlBody(
      "const db = sql; yield* pipe(HttpClient.get(url),db.afterCommit,sql.withTransaction)",
    ),
    sqlBody(
      "yield* sql.withTransaction(sql.afterCommit(HttpClient.post(url).pipe(Effect.orDie)))",
    ),
    sqlBody(
      "yield* pipe(HttpClient.get(url), sql.afterCommit, sql.withTransaction)",
    ),
    sqlBody("yield* HttpClient.get(url); yield* sql.withTransaction(job)"),
    sqlBody(
      "yield* sql.withTransaction(Effect.gen(function*(){ return HttpClient.get(url) }))",
    ),
    sqlBody(
      "const cache = new Map(); yield* sql.withTransaction(cache.get(key))",
    ),
    sqlBody(
      "function unrelated(HttpClient) { return sql.withTransaction(HttpClient.get(key)) }",
    ),
    sqlBody(
      "function unrelated(sql) { return sql.withTransaction(HttpClient.get(url)) }",
    ),
    sqlBody(
      "yield* sql.withTransaction(Effect.map(job, () => HttpClient.get(url)))",
    ),
    sqlBody("yield* sql.withTransaction(Effect.succeed(HttpClient.get(url)))"),
    sqlBody(
      'Effect.fn("Repo.write")(function*(){yield* job}, sql.withTransaction, Effect.andThen(HttpClient.get(url)))',
    ),
  ],
);

files.push(
  ...Arr.map(
    [
      "const times = 3; const policy = { times }; Effect.retry(policy)",
      "Effect.retry(job, Schedule.recurs(2))",
      "Effect.retry(job, {schedule: Schedule.recurs(3), while: undefined})",
      "Effect.retry({schedule: Schedule.recurs(3), times: undefined})",
      "const absent = undefined; Effect.retry({times: 1, until: absent})",
      "const attempts = 3; Effect.retry({ schedule: Schedule.recurs(attempts) })",
      "Effect.retry(job, { schedule: Schedule.exponential(100), times: 2 })",
      "const interval = Schedule.spaced(100); Effect.retry({ times: 2, schedule: interval })",
    ],
    (body, index) => ({
      rule: "anti-slop-effect/review-retry-filter",
      bad: true,
      source: `import { Effect, Schedule } from "effect"; ${body}`,
      filename: `.cache/ratchet-${process.pid}/src/retry-filter-${index}.ts`,
    }),
  ),
);

files.push({
  rule: "anti-slop-effect/no-input-sized-concurrency",
  bad: true,
  source:
    'import { Effect } from "effect"; const opts = { concurrency: items.length }; Effect.all(items, opts)',
  filename: `.cache/ratchet-${process.pid}/src/input-sized-options.ts`,
});

files.push(
  ...Arr.map(
    [
      ["Effect.all(items.map(write), { concurrency: items.length })", true],
      [
        "let source = jobs; const tasks = source.map(write); if (cap) source = jobs.slice(0,4); else source = jobs.slice(0,8); Effect.all(tasks, { concurrency: source.length })",
        false,
      ],
      [
        "let source = jobs; const tasks = source.map(write); if (cap) {source = jobs.slice(0,4)} else if (tiny) {source = jobs.slice(0,1)} else {source = jobs.slice(0,8)}; Effect.all(tasks, { concurrency: source.length })",
        false,
      ],
      [
        "let source = jobs; const tasks = source.map(write); if (cap) source = jobs.slice(0,4); else source = source; Effect.all(tasks, { concurrency: source.length })",
        true,
      ],
      [
        "let source = jobs; const tasks = source.map(write); if (cap) source = jobs.slice(0, 4); Effect.all(tasks, { concurrency: source.length })",
        true,
      ],
      [
        "let source = jobs; const tasks = source.map(write); if (cap) { source = jobs.slice(0, 4); Effect.all(tasks, { concurrency: source.length }) }",
        false,
      ],
      [
        "let source = jobs; const tasks = source.map(write); source = jobs.slice(0, 4); Effect.all(tasks, { concurrency: source.length })",
        false,
      ],
      [
        "let source = jobs; const tasks = source.map(write); Effect.all(tasks, { concurrency: source.length })",
        true,
      ],
      [
        "const tasks = items.map(write); Effect.all(tasks, { concurrency: items.length })",
        true,
      ],
      [
        "const items = jobs.slice(0,4); const tasks = items.map(write); Effect.all(tasks, { concurrency: items.length })",
        false,
      ],
      [
        "const tasks = items.map(write); function run(items) { Effect.all(tasks, { concurrency: items.length }) }",
        false,
      ],
      [
        "const concurrency = items.length; Effect.forEach(items, write, { concurrency })",
        true,
      ],
      [
        "const items = [a,b]; Effect.all(items.map(write), { concurrency: items.length })",
        false,
      ],
      [
        "const items = jobs.slice(0,4); Effect.all(items.map(write), { concurrency: items.length })",
        false,
      ],
      [
        "const concurrency = items.length; function run(items) { Effect.all(items.map(write), { concurrency }) }",
        false,
      ],
      ["Effect.all(items.map(write), { concurrency: queue.length })", false],
    ],
    ([body, bad], index) => ({
      rule: "anti-slop-effect/no-input-sized-concurrency",
      bad,
      source: `import { Effect } from "effect"; ${body}`,
      filename: `.cache/ratchet-${process.pid}/src/mapped-${index}.ts`,
    }),
  ),
);

// The literal and input-sized policies must agree about fixed inputs.
const collectionCases = [
  ["const items = [a, b] as const", false],
  ["const items = [a, b]", false],
  ["const items = [a, b]; items.shift()", false],
  ["const items = jobs.slice(0,4); items.splice(0,1)", false],
  ["const items = [a,b]; items.length = 0", false],
  ["const items = [a,b]; items.splice(...args)", true],
  ["const batch = jobs.slice(0,4); const items = batch.map(write)", false],
  [
    "const batch = jobs.slice(0,4); const items = batch.map(write); batch.push(...jobs)",
    false,
  ],
  [
    "const batch = jobs.slice(0,4); batch.push(...jobs); const items = batch.map(write)",
    true,
  ],
  ["const items = jobs.slice(0,4).map(write); items.push(...jobs)", true],
  ["const items = jobs.map(write)", true],
  ["const items = [a, b]; const alias = items; alias.pop()", false],
  ["const pair = [a, b] as const; const items = pair", false],
  ["declare const items: readonly [Job, Job]", false],
  ["const items = jobs.slice(0, 4)", false],
  ["const cap = 8; const items = jobs.slice(0, cap)", false],
  ["const cap = jobs.length; const items = jobs.slice(0, cap)", true],
  ["const items = jobs.slice(0, 4); items.push(...jobs)", true],
  ["const items = [a, b]; const alias = items; alias.length = size", true],
  ["declare const items: readonly [first: Job, ...others: Job[]]", true],
  ["const items = jobs.slice(0, limit)", true],
  ["const items = jobs.slice(0, -1)", true],
  ["const items = [a, ...jobs]", true],
  ["declare const items: readonly [Job, ...Job[]]", true],
  ["const items = [a]; items.push(...jobs)", true],
  ["const items = [a]; const copy = items; copy.splice(0, 1, ...jobs)", true],
  ["const items = [a]; items.length = amount", true],
  [
    "const items = [a]; runLater(items => E.all(items, { concurrency: 4 }))",
    false,
  ],
];

files.push(
  ...Arr.flatMap(
    [
      ["effect/noUnboundedConcurrency", '"unbounded"'],
      ["anti-slop-effect/no-input-sized-concurrency", "items.length"],
    ],
    ([rule, limit]) =>
      Arr.map(collectionCases, ([setup, bad], index) => ({
        rule,
        bad,
        source: `import { Effect as E } from "effect"; ${setup}; E.all(items, { concurrency: ${limit} })`,
        filename: `.cache/ratchet-${process.pid}/src/${rule}-collection-${index}.ts`,
      })),
  ),
);

files.push(
  ...Arr.flatMap(
    [
      ["effect/noUnboundedConcurrency", '"unbounded"'],
      ["anti-slop-effect/no-input-sized-concurrency", "tasks.length"],
    ],
    ([rule, limit]) => {
      const traverse = `E.all(tasks, { concurrency: ${limit} })`;

      const cases = [
        [
          `const batch = [a]; ((_count) => { const tasks = batch.map(write); return ${traverse} })(batch.push(...jobs))`,
          true,
        ],
        [
          `const batch = [a]; ((_count) => { const tasks = batch.map(write); batch.push(...jobs); return ${traverse} })(0)`,
          false,
        ],
        [
          `for (const batch = [a]; more(); step()) { const tasks = batch.map(write); ${traverse}; batch.push(...page) }`,
          true,
        ],
        [
          `const batch = [a]; (() => { const tasks = batch.map(write); ${traverse} })(); batch.push(...jobs)`,
          false,
        ],
        [
          `const batch = [a]; (function () { const tasks = batch.map(write); ${traverse} })(); batch.push(...jobs)`,
          false,
        ],
        [
          `const batch = [a]; (async () => { await wait(); const tasks = batch.map(write); ${traverse} })(); batch.push(...jobs)`,
          true,
        ],
        [
          `const batch = [a]; for (const page of pages) { const tasks = batch.map(write); ${traverse}; batch.push(...page) }`,
          true,
        ],
        [
          `for (const page of pages) { const batch = [a]; const tasks = batch.map(write); ${traverse}; batch.push(...page) }`,
          false,
        ],
        [
          `const tasks = [a].map(write); const run = () => ${traverse}; tasks.push(...jobs); run()`,
          true,
        ],
        [
          `const batch = [a]; const tasks = batch.map(write); const run = () => ${traverse}; batch.push(...jobs); run()`,
          false,
        ],
      ];

      return Arr.map(cases, ([body, bad], index) => ({
        rule,
        bad,
        source: `import { Effect as E } from "effect"; ${body}`,
        filename: `.cache/ratchet-${process.pid}/src/${rule}-delayed-${index}.ts`,
      }));
    },
  ),
);

files.push({
  rule: "effect/noUnboundedConcurrency",
  bad: true,
  source:
    'import { Effect } from "effect"; Effect.all([...jobs], { concurrency: "unbounded" })',
  filename: `.cache/ratchet-${process.pid}/src/spread-jobs.ts`,
});

// A write invalidates the tuple initializer only while the alias still points at it.
const tupleCases = [
  ["pair[0] = Schedule.recurs(3)", false],
  ["const alias = pair; alias[1] = Schedule.once", false],
  ["const alias = pair satisfies Tuple; alias[0] = Schedule.once", false],
  ["let alias: Tuple; alias = pair; alias[0] = Schedule.once", false],
  ["const alias = pair; [alias[0]] = [Schedule.once]", false],
  ["const alias = pair; ({ item: alias[0] } = { item: Schedule.once })", false],
  ["pair.splice(0, 1, Schedule.once)", false],
  ['const alias = pair; alias["splice"](0, 1, Schedule.once)', false],
  ["const alias = pair; alias[`splice`](0, 1, Schedule.once)", false],
  ["let alias = pair; { alias = other } alias[0] = Schedule.once", true],
  [
    "let alias = pair; if (replace()) { alias = other; alias[0] = Schedule.once }",
    true,
  ],
  [
    "let alias = pair; if (replace()) { alias = other; } else { alias[0] = Schedule.once }",
    false,
  ],
  [
    "let alias = pair; if (replace()) { { alias = other } alias[0] = Schedule.once } alias[1] = Schedule.once",
    false,
  ],
  [
    "let alias = pair; if (replace()) alias = other; alias[0] = Schedule.once",
    false,
  ],
  [
    "let alias = pair; if (replace()) { alias = other } alias[0] = Schedule.once",
    false,
  ],
  [
    "let alias = pair; replace() && (alias = other); alias[0] = Schedule.once",
    false,
  ],
  ["let alias = pair; alias = alias; alias[0] = Schedule.once", false],
  [
    "let alias = pair; alias = [Schedule.forever, Schedule.forever]; alias[0] = Schedule.once",
    true,
  ],
  [
    "let alias: Tuple = [Schedule.once, Schedule.once]; alias[0] = Schedule.once; alias = pair",
    true,
  ],
  ["const alias = pair; const first = alias[0]", true],
];

files.push(
  ...Arr.map(tupleCases, ([edit, bad], index) => ({
    rule: "anti-slop-effect/no-unbounded-retry",
    bad,
    source: `import { Effect, Schedule } from "effect"; type Tuple = [Schedule.Schedule<unknown>, Schedule.Schedule<unknown>]; declare function replace(): boolean; const other: Tuple = [Schedule.once, Schedule.once]; const pair: Tuple = [Schedule.forever, Schedule.forever]; ${edit}; Effect.retry(job, Schedule.max(pair))`,
    filename: `.cache/ratchet-${process.pid}/src/retry-edit-${index}.ts`,
  })),
);

files.push(
  ...Arr.map(["min", "max"], (method) => ({
    rule: "anti-slop-effect/no-unbounded-retry",
    bad: true,
    source: `import { Effect, Schedule } from "effect"; const every = Schedule.spaced(200); const intervals = [every, Schedule.spaced(400)] as const; Effect.retry(job, Schedule.${method}(intervals))`,
    filename: `.cache/ratchet-${process.pid}/src/retry-${method}-array.ts`,
  })),
);

files.push(
  {
    rule: "anti-slop-effect/no-input-sized-concurrency",
    bad: true,
    source:
      'import { Effect } from "effect"; list.map(items => Effect.all(items, { concurrency: items.length }))',
    filename: `.cache/ratchet-${process.pid}/src/input-sized-all.ts`,
  },
  {
    rule: "anti-slop-effect/review-retry-filter",
    bad: true,
    source:
      'import * as E from "effect/Effect"; E.retry(request, { times: 3 })',
    filename: `.cache/ratchet-${process.pid}/src/retry-direct.ts`,
  },
  {
    rule: "ai-guard/no-assertionless-test",
    bad: true,
    source:
      'import {it} from "vitest"; import {check} from "./support/properties.js"; it("reads",()=>{const check=()=>42; check()})',
    filename: `.cache/ratchet-${process.pid}/src/shadow.test.ts`,
  },
  {
    rule: "enfect/effect-run-in-body",
    bad: true,
    source: "export const run = Effect.runPromiseWith(context)",
    filename: `.cache/ratchet-${process.pid}/src/runner.ts`,
  },
  {
    rule: "enfect/effect-run-in-body",
    bad: true,
    source:
      'import { Effect as E } from "effect"; export const run = value.pipe(E["runFork"])',
    filename: `.cache/ratchet-${process.pid}/src/runner-alias.ts`,
  },
);

const typed = `.cache/ratchet-${process.pid}/src/byte-offsets.ts`;

const fixtures = [
  ...files,
  {
    filename: typed,
    source:
      '\uFEFFexport const separator = "\u2028🔍";\nexport const run = async () => fetch("/");\nexport const read = (value: unknown) => value as number;',
  },
];

// Native examples need the same Effect plugin settings as workspace source.
const inputs = [
  ...fixtures,
  {
    filename: `.cache/ratchet-${process.pid}/src/effecttsgo/tsconfig.json`,
    source: '{"extends":"../../../../packages/config-typescript/base.json"}',
  },
];

const writeFixtures = Effect.forEach(
  inputs,
  (file) =>
    Effect.tryPromise({
      try: () => Bun.write(file.filename, file.source),
      catch: (cause) => ({ file: file.filename, cause }),
    }),
  { discard: true },
);

await Effect.runPromise(writeFixtures);

const { findings, diagnostics } = scan(
  Arr.map(fixtures, (file) => file.filename),
  coverage,
);

const reason = "Type-aware diagnostics count offsets after the UTF-8 BOM.";

verifyNative(
  [
    {
      file: typed,
      reason,
      rule: "effecttsgo/async-function",
      operations: ["run"],
    },
    {
      file: typed,
      reason,
      rule: "effecttsgo/global-fetch",
      operations: ['run: fetch("/")'],
    },
    {
      file: typed,
      reason,
      rule: "typescript/no-unsafe-type-assertion",
      operations: ["value as number"],
    },
  ],
  diagnostics,
);

const removeFixtures = Effect.forEach(
  inputs,
  (file) =>
    Effect.tryPromise({
      try: () => Bun.file(file.filename).delete(),
      catch: (cause) => ({ file: file.filename, cause }),
    }),
  { discard: true },
);

await Effect.runPromise(removeFixtures);

for (const file of files) {
  if (!file.bad && Text.startsWith(file.rule, "effecttsgo/")) {
    const unexpected = Arr.filter(
      diagnostics,
      (row) => row.filename === file.filename,
    );

    for (const row of unexpected)
      fail(`${file.filename} failed ${row.code}: ${row.message}`);

    continue;
  }

  const matches = Arr.filter(
    findings,
    (row) => row.rule === file.rule && row.filename === file.filename,
  );

  if (
    file.bad
      ? !Arr.some(matches, (row) => row.line === (expectedLine[file.rule] ?? 1))
      : matches.length > 0
  ) {
    process.stderr.write(
      `Unexpected ${file.rule} diagnostics in ${file.filename} on ${file.bad ? "invalid" : "valid"} example. Lines ${Arr.join(
        Arr.map(matches, (row) => String(row.line)),
        ", ",
      )}\n`,
    );
    process.exitCode = 1;
  }
}

// A line starting with ++ in the source resembles a new-file header in a diff.
const diff = parseDiff(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -2 +2 @@
-before
+++ counter
@@ -6 +6 @@
-before
+after
@@ -10 +9,0 @@
-removed
diff --git "a/a\\"b.ts" "b/a\\"b.ts"
--- "a/a\\"b.ts"
+++ "b/a\\"b.ts"
@@ -1 +1 @@
-before
+after`);

if (!diff.get('a"b.ts')?.has(1)) fail("Missing Git-quoted path.");

const touched = diff.get("a.ts");

if (
  !touched ||
  overlaps(touched, 3, 5) ||
  !overlaps(touched, 5, 7) ||
  !overlaps(touched, 10, 10)
)
  fail("Changed lines must include multiline reports and deletion boundaries.");
