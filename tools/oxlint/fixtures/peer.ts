import { Effect } from "effect";

export const peer = Effect.tryPromise; // expect boundary(interop)
export const sync = Effect.try; // expect boundary(interop)
export const run = Effect.runPromise; // expect boundary(interop)

import { Data } from "effect";
import { tryPromise as fromPeer } from "effect/Effect"; // expect boundary(interop)

class PeerFailure extends Data.TaggedError("PeerFailure")<{ cause: unknown }> {}
declare const read: () => PromiseLike<string>;

export const failed = Effect.tryPromise({
  try: read,
  catch: () => "peer failed", // expect boundary(typed-failure)
});
export const template = fromPeer({
  try: read,
  catch() {
    return `peer failed`; // expect boundary(typed-failure)
  },
});
export const typed = Effect.tryPromise({
  try: read,
  catch: (cause) => new PeerFailure({ cause }),
});

export const checked = fromPeer({
  try: read,
  catch: () => "bad", // expect boundary(typed-failure)
} satisfies { try: typeof read; catch: () => string });

const map = (cause: unknown) => new PeerFailure({ cause });
export const duplicate = Effect.tryPromise({ try: read, catch: map }); // expect boundary(interop)
export const different = Effect.tryPromise({ try: () => read(), catch: map }); // expect boundary(interop)
