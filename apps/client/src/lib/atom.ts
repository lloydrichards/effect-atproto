import { Layer } from "effect";
import { Atom } from "effect/reactivity";
import { FetchHttpClient } from "effect/http";

// NOTE: Modules append additional runtime layers through Layer.mergeAll.
const RuntimeLayer = Layer.mergeAll(FetchHttpClient.layer);

export const runtime = Atom.runtime(RuntimeLayer);
