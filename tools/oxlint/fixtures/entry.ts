import { Effect, Layer } from "effect";
import { runPromise as run } from "effect/Effect"; // expect boundary(interop)

const program = Effect.void;
export const nested = Effect.sync(() => Effect.runFork(program)); // expect boundary(interop)
export const outer = Effect.runFork(program);
export const duplicate = Effect.runFork(program); // expect boundary(interop)
export const extra = Effect.runFork(Effect.void); // expect boundary(interop)
export const wrong = Effect.runPromise(program); // expect boundary(interop)
export const piped = program.pipe(Effect.runFork); // expect boundary(interop)
export const inner = Effect.sync(() => run(program));
export const shadow = (Effect: { runFork: () => void }) => Effect.runFork();
export const bridge = Effect.try; // expect boundary(interop)

const store = Layer.empty;
export const withStore = Effect.provide(store);
export const withOther = Effect.provide(store); // expect boundary(fixture-provider)
export const withUnknown = () => Effect.provide(Layer.empty); // expect boundary(fixture-provider)
export const alias = Effect.provide; // expect boundary(fixture-provider)

export function duplicateProvider() {
  const withStore = Effect.provide(store); // expect boundary(fixture-provider)

  return withStore;
}

export function differentInput() {
  const withStore = Effect.provide(Layer.empty); // expect boundary(fixture-provider)

  return withStore;
}

const options = { local: true } as const;
export const reusable = Effect.provide(store, options); // expect boundary(fixture-provider)
export const immediate = Effect.provide(program, store);

const { layer: directLayer } = { layer: Layer.empty };
export const provided = Effect.provide(program, directLayer);

const providers = { layer: Layer.empty, options };
const { layer, options: flags } = providers;
export const configured = Effect.provide(layer, flags); // expect boundary(fixture-provider)
export const directly = Effect.provide(program, layer);

const config = { fixture: providers, omitted: undefined };
const {
  fixture: { options: nestedFlags, layer: nestedLayer },
} = config;
const { options: explicit = {} } = providers;
const { options: missing = options } = {};
const [pairLayer, pairFlags] = [layer, options] as const;
export const tupleProvider = Effect.provide(pairLayer, pairFlags); // expect boundary(fixture-provider)
export const tupleLayer = Effect.provide(program, pairLayer);
const { omitted: fallback = { local: true } } = config;
const { layer: concrete = { local: true } } = providers;
export const withExplicit = Effect.provide(layer, explicit); // expect boundary(fixture-provider)
export const withDefault = Effect.provide(layer, missing); // expect boundary(fixture-provider)
export const withFallback = Effect.provide(layer, fallback); // expect boundary(fixture-provider)
export const withNested = Effect.provide(layer, nestedFlags); // expect boundary(fixture-provider)
export const dataFirst = Effect.provide(program, nestedLayer);
export const actual = Effect.provide(program, concrete);

const combined = { options, omitted: undefined };
const { options: saved, omitted: reused = saved } = combined;
export const withSibling = Effect.provide(layer, reused); // expect boundary(fixture-provider)
const layers = [layer, layer] as const;
const [, selected, spreadOptions] = [...layers, options] as const;
export const afterSpread = Effect.provide(layer, spreadOptions); // expect boundary(fixture-provider)
export const spreadLayer = Effect.provide(program, selected);
const { options: copied } = { ...combined };
export const withSpread = Effect.provide(layer, copied); // expect boundary(fixture-provider)

const tag = "tag" as const;
const { options: besideArray } = { options, ...[0] };
const { options: besideKey } = { options, [tag]: 0 };
const override = "options" as const;
const { options: overwritten } = { ...combined, [override]: layer };
export const withArray = Effect.provide(layer, besideArray); // expect boundary(fixture-provider)
export const withTag = Effect.provide(layer, besideKey); // expect boundary(fixture-provider)
export const afterOverride = Effect.provide(program, overwritten);

let key: "layer" | "options" = "options";
const { [key]: captured } = providers;
key = "layer";
const { [key]: selectedLayer } = providers;
const { [key]: selectedWithDefault = options } = providers;
export const beforeChange = Effect.provide(layer, captured); // expect boundary(fixture-provider)
export const afterChange = Effect.provide(program, selectedLayer);
export const afterChangeWithDefault = Effect.provide(
  program,
  selectedWithDefault,
);

key = "options";
const { [key]: selectedOptions } = providers;
export const backToOptions = Effect.provide(layer, selectedOptions); // expect boundary(fixture-provider)

declare const context: never;
export const bound = Effect.runPromiseWith(context); // expect boundary(interop)
export const approved = Effect.runPromiseWith(context)(program);
export const changed = Effect.runPromiseWith(context)(Effect.void); // expect boundary(interop)
export const repeated = Effect.runPromiseWith(context)(program); // expect boundary(interop)

// Preserve the UTF-8 BOM and literal Unicode line separator in this fixture.
export const separator = " ";
export const unicode = /* 日本語 🔍 */ Bun;
