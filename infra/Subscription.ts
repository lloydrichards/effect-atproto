import { Effect, Schedule } from "effect";

const interval = Schedule.spaced("250 millis");

// Each worker lives until scoped shutdown, a clean stream end or a terminal
// failure. Surface persistent outages once per 240 failed connections.
export function followSubscription<E>(
  origin: string,
  transient: (error: E) => boolean,
) {
  return <R>(attempt: Effect.Effect<void, E, R>) =>
    attempt.pipe(
      Effect.retry({ schedule: interval, times: 239, while: transient }),
      Effect.as(false),
      Effect.catchIf(transient, (error) =>
        Effect.logWarning("Subscription still disconnected", error).pipe(
          Effect.annotateLogs({ origin }),
          Effect.as(true),
        ),
      ),
      Effect.repeat({
        schedule: interval,
        while: (disconnected) => disconnected,
      }),
      Effect.asVoid,
    );
}
