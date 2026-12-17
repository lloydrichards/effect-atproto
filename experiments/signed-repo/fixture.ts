import { Effect, Schema } from "effect";

export const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
export const collection = "app.bsky.feed.post";
export const rkey = "3jui7kd2z2y2e";
export const record = {
  $type: collection,
  text: "A signed post for the repository spike.",
  createdAt: "2026-12-17T00:00:00.000Z",
};

export class SpikeError extends Schema.TaggedError<
  SpikeError,
  { readonly brand: unique symbol }
>()("SpikeError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

export const attempt = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new SpikeError({ operation, cause }),
  });
