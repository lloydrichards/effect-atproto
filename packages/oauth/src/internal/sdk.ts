import { Effect } from "effect";

/** @internal Map SDK rejections and synchronous host exceptions to safe errors. */
export const oauth = <A, E>(options: {
  try: (signal: AbortSignal) => PromiseLike<A>;
  catch: (cause: unknown) => E;
}) =>
  Effect.callback<A, E>((resume, signal) => {
    void options.try(signal).then(
      (value) => resume(Effect.succeed(value)),
      (cause: unknown) => resume(Effect.fail(options.catch(cause))),
    );
  }).pipe(Effect.catchDefect((cause) => Effect.fail(options.catch(cause))));
