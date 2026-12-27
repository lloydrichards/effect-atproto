/**
 * Allocate sortable record keys or repository revisions with
 * {@link Generator}. Use {@link Syntax.Tid} to validate a timestamp
 * identifier (TID) and {@link PartsFromString} to inspect its parts.
 *
 * ## Quickstart
 *
 * **Example** (Allocate two record keys in ascending order)
 *
 * ```ts
 * import { Effect } from "effect";
 * import { Tid } from "@effect-atproto/core";
 *
 * const keys = Effect.gen(function* () {
 *   const generator = yield* Tid.Generator;
 *   const first = yield* generator.next();
 *   const second = yield* generator.next();
 *   return [first, second] as const;
 * });
 *
 * const [first, second] = await Effect.runPromise(
 *   keys.pipe(Effect.provide(Tid.Generator.layer)),
 * );
 * console.log(first < second); // true
 * ```
 */

import {
  Clock,
  Context,
  Effect,
  Layer,
  Random,
  Ref,
  Schema,
  SchemaGetter,
  SchemaIssue,
  Option,
  Order as OrderModule,
  String as Text,
} from "effect";
import { Tid } from "./Syntax.js";

/**
 * Compare TIDs by timestamp, breaking ties by clock identifier.
 */
export const Order: OrderModule.Order<Tid> = OrderModule.String;

const alphabet = "234567abcdefghijklmnopqrstuvwxyz";
const maxTimestamp = (1n << 53n) - 1n;
const maxClockId = 1023;
const length = 13;

const Parts = Schema.Struct({
  timestamp: Schema.BigInt.check(
    Schema.isBetweenBigInt({ minimum: 0n, maximum: maxTimestamp }),
  ),
  clockId: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: maxClockId }),
  ),
});

/**
 * Decode a TID into its timestamp in microseconds since the Unix epoch
 * and its clock identifier. Encode the parts to get the sortable string.
 *
 * **Details**
 *
 * The timestamp is a 53-bit nonnegative `bigint` and the clock identifier
 * is an integer from 0 to 1023. The reserved high bit must be zero.
 *
 * **Example** (Inspect the timestamp and clock identifier of a revision)
 *
 * ```ts
 * import { Schema } from "effect";
 * import { Tid } from "@effect-atproto/core";
 *
 * const parts = Schema.decodeUnknownSync(Tid.PartsFromString)("3jzfcijpj2z2a");
 * console.log(parts.timestamp); // 1688137381887007n
 * console.log(parts.clockId); // 6
 * const revision = Schema.encodeSync(Tid.PartsFromString)(parts);
 * ```
 */
export const PartsFromString = Tid.pipe(
  Schema.decodeTo(Parts, {
    decode: SchemaGetter.transformEffect((tid: string) => {
      let bits = 0n;

      for (const digit of tid) {
        const index = Text.indexOf(alphabet, digit);

        if (Option.isNone(index))
          return Effect.fail(
            new SchemaIssue.InvalidValue({ message: "Invalid TID digit." }),
          );
        bits = (bits << 5n) | BigInt(index.value);
      }

      return Effect.succeed({
        timestamp: bits >> 10n,
        clockId: Number(bits & 1023n),
      });
    }),
    encode: SchemaGetter.transform(
      ({ timestamp, clockId }: typeof Parts.Type) => {
        let bits = (timestamp << 10n) | BigInt(clockId);
        let tid = "";

        for (let index = 0; index < length; index++) {
          tid = alphabet[Number(bits & 31n)] + tid;
          bits >>= 5n;
        }

        return Tid.make(tid);
      },
    ),
  }),
);

const decodeParts = Schema.decodeEffect(PartsFromString);
const encodeParts = Schema.encodeEffect(PartsFromString);

/**
 * Allocate TIDs from the Effect clock. Each generator shares one random
 * clock identifier and a strictly increasing timestamp across calls,
 * including concurrent requests and wall clock rollbacks.
 *
 * **Gotchas**
 *
 * Independent generators keep separate state. Share one instance across
 * writes that need a common order and pass the last persisted TID to
 * {@link Generator.next} after a restart.
 */
export class Generator extends Context.Service<
  Generator,
  {
    /**
     * Allocate a TID with a timestamp strictly after the previous allocation
     * and the optional persisted TID. The generator advances by a microsecond
     * when the current clock reading is too early.
     *
     * **Details**
     *
     * An invalid previous TID or an exhausted timestamp range fails with a
     * schema error. A failed call leaves the last successful allocation intact.
     *
     * **Example** (Continue from a saved revision)
     *
     * ```ts
     * import { Effect } from "effect";
     * import { Tid } from "@effect-atproto/core";
     *
     * const resume = (previous: string) =>
     *   Effect.gen(function* () {
     *     const generator = yield* Tid.Generator;
     *     return yield* generator.next(previous);
     *   });
     *
     * const next = await Effect.runPromise(
     *   resume("3jzfcijpj2z2a").pipe(Effect.provide(Tid.Generator.layer)),
     * );
     * ```
     */
    readonly next: (
      previous?: string,
    ) => Effect.Effect<Tid, Schema.SchemaError>;
  }
>()("effect-atproto/Tid/Generator") {
  private static readonly make = Effect.gen(function* () {
    const clockId = yield* Random.nextIntBetween(0, maxClockId);
    const last = yield* Ref.make(-1n);

    const next = Effect.fn("Tid.Generator.next")(function* (previous?: string) {
      const after =
        previous === undefined ? -1n : (yield* decodeParts(previous)).timestamp;

      const now = (yield* Clock.currentTimeNanos) / 1000n;

      const timestamp = yield* Ref.modify(last, (lastTimestamp) => {
        const lowerBound = lastTimestamp > after ? lastTimestamp : after;
        const nextTimestamp = now > lowerBound ? now : lowerBound + 1n;

        return [
          nextTimestamp,
          nextTimestamp <= maxTimestamp ? nextTimestamp : lastTimestamp,
        ];
      });

      return yield* encodeParts({ timestamp, clockId }).pipe(
        Effect.flatMap(Schema.decodeEffect(Tid)),
      );
    });

    return Generator.of({ next });
  });

  /**
   * Initialize a {@link Generator} with an empty allocation history. Provide
   * the layer around the whole sequence of writes to share its state.
   */
  static readonly layer = Layer.effect(this, this.make);
}
