import { Effect } from "effect";
import { runPromise as run } from "effect/Effect";

export const outer = Effect.runFork(Effect.void);
export const inner = Effect.sync(() => run(Effect.void)); // expect boundary(interop)
export const bridge = Effect.try; // expect boundary(interop)
