import { Array as Arr, BigInt as Int64, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { check } from "./support/properties.js";
import { Tid } from "../src/index.js";

const decode = Schema.decodeUnknownEffect(Tid.PartsFromString);
const encode = Schema.encodeEffect(Tid.PartsFromString);

// https://atproto.com/specs/tid — sortable base32, 53 timestamp bits and 10 clock bits.
describe("Tid", () => {
  const parts = Schema.Struct({
    timestamp: Schema.BigInt.check(
      Schema.isBetweenBigInt({ minimum: 0n, maximum: (1n << 53n) - 1n }),
    ),
    clockId: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1023 })),
  });

  it("preserves each part and sorts by timestamp then clock ID", () =>
    check(Schema.Tuple([parts, parts]), ([a, b]) =>
      Effect.gen(function* () {
        const left = yield* encode(a);
        const right = yield* encode(b);

        const sameTime = yield* encode({
          timestamp: a.timestamp,
          clockId: b.clockId,
        });

        const decoded = yield* decode(left);
        const earlierClock = a.clockId < b.clockId;

        const earlier =
          a.timestamp === b.timestamp
            ? earlierClock
            : a.timestamp < b.timestamp;

        return (
          decoded.timestamp === a.timestamp &&
          decoded.clockId === a.clockId &&
          left < sameTime === earlierClock &&
          left < right === earlier &&
          (left === right) ===
            (a.timestamp === b.timestamp && a.clockId === b.clockId)
        );
      }),
    ).pipe(Effect.runPromise));

  it.each([
    ["2222222222222", 0n, 0],
    ["3jzfcijpj2z2a", 1688137381887007n, 6],
    ["bzzzzzzzzzzzz", 9007199254740991n, 1023],
  ])("round-trips %s", (wire, timestamp, clockId) =>
    Effect.runPromise(
      Effect.gen(function* () {
        expect(yield* decode(wire)).toEqual({ timestamp, clockId });
        expect(yield* encode({ timestamp, clockId })).toBe(wire);
      }),
    ),
  );

  it.each(["k222222222222", "3jzfcijpj2z2a\n"])(
    "rejects malformed wire value %j",
    (wire) => expect(Schema.is(Tid.Tid)(wire)).toBe(false),
  );

  it("validates the reserved bit and the clock identifier width", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        expect((yield* Effect.flip(decode("c222222222222")))._tag).toBe(
          "SchemaError",
        );
        expect(
          (yield* Effect.flip(encode({ timestamp: 10n, clockId: 1024 })))._tag,
        ).toBe("SchemaError");
      }),
    ));

  it("allocates unique keys concurrently and advances after clock rollback", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const tids = yield* Tid.Generator;

        yield* TestClock.setTime(1000);

        const concurrent = yield* Effect.all(
          [tids.next(), tids.next(), tids.next()],
          { concurrency: "unbounded" },
        );

        const decoded = yield* Effect.forEach(concurrent, (tid) => decode(tid));

        const timestamps = Arr.sort(
          Arr.map(decoded, ({ timestamp }) => timestamp),
          Int64.Order,
        );

        expect(timestamps).toEqual([1000000n, 1000001n, 1000002n]);
        expect(new Set(Arr.map(decoded, ({ clockId }) => clockId)).size).toBe(
          1,
        );

        yield* TestClock.setTime(0);

        expect((yield* decode(yield* tids.next())).timestamp).toBe(1000003n);

        const persisted = yield* encode({ timestamp: 2000000n, clockId: 20 });

        expect((yield* decode(yield* tids.next(persisted))).timestamp).toBe(
          2000001n,
        );
      }).pipe(Effect.provide([Tid.Generator.layer, TestClock.layer()])),
    ));

  it("keeps allocating after rejecting an exhausted previous TID", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const tids = yield* Tid.Generator;
        const error = yield* Effect.flip(tids.next("bzzzzzzzzzzzz"));

        expect(error._tag).toBe("SchemaError");
        expect((yield* decode(yield* tids.next())).timestamp).toBe(0n);
      }).pipe(Effect.provide([Tid.Generator.layer, TestClock.layer()])),
    ));
});
