/**
 * Validates AT Protocol timestamp identifiers and generates them from the
 * Effect clock. Use {@link PartsFromString} to read or construct wire values
 * and {@link Generator} to allocate keys in ascending order.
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
  String as Text,
} from "effect";

const alphabet = "234567abcdefghijklmnopqrstuvwxyz";
const maxTimestamp = (1n << 53n) - 1n;
const maxClockId = 1023;
const length = 13;

/**
 * Validates a canonical, 13-character timestamp identifier on the wire.
 */
export const Tid = Schema.String.check(
  Schema.isPattern(/^[2-7a-j][2-7a-z]{12}$/),
);

/**
 * A decoded {@link Tid} string suitable for use as a record key or revision.
 */
export type Tid = typeof Tid.Type;

const Parts = Schema.Struct({
  timestamp: Schema.BigInt.check(
    Schema.isBetweenBigInt({ minimum: 0n, maximum: maxTimestamp }),
  ),
  clockId: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: maxClockId }),
  ),
});

/**
 * Decodes a TID into microseconds since the Unix epoch and its 10-bit clock
 * identifier. The reserved high bit must be zero. Encoding produces the
 * canonical sortable string.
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

        return tid;
      },
    ),
  }),
);

const decodeParts = Schema.decodeEffect(PartsFromString);
const encodeParts = Schema.encodeEffect(PartsFromString);

/**
 * Allocates TIDs with one random clock identifier per layer. Calls share a
 * monotonic timestamp, including when the wall clock moves backwards.
 */
export class Generator extends Context.Service<
  Generator,
  {
    /**
     * Allocate a TID with a timestamp strictly after the previous allocation
     * and, when supplied, the persisted previous TID. An invalid previous TID
     * or exhausted timestamp range fails with a schema error.
     */
    readonly next: (previous?: Tid) => Effect.Effect<Tid, Schema.SchemaError>;
  }
>()("effect-atproto/Tid/Generator") {
  private static readonly make = Effect.gen(function* () {
    const clockId = yield* Random.nextIntBetween(0, maxClockId);
    const last = yield* Ref.make(-1n);

    const next = Effect.fn("Tid.Generator.next")(function* (previous?: Tid) {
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

      return yield* encodeParts({ timestamp, clockId });
    });

    return Generator.of({ next });
  });

  /**
   * Initialize a generator. Reuse the layer across writes that share an
   * allocation order and pass a persisted lower bound after restart.
   */
  static readonly layer = Layer.effect(this, this.make);
}
