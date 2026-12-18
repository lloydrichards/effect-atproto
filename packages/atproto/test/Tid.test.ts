import { Array as Arr, BigInt as Int64, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { Tid } from "../src/index.js";

const decode = Schema.decodeUnknownEffect(Tid.PartsFromString);
const encode = Schema.encodeEffect(Tid.PartsFromString);

describe("Tid", () => {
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

  it.each([
    "3jzf-cij-pj2z-2a",
    "3JZFCIJPJ2Z2A",
    "k222222222222",
    "3jzfcijpj2z2a\n",
  ])("rejects malformed wire value %j", (wire) =>
    expect(Schema.is(Tid.Tid)(wire)).toBe(false),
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

        const parts = yield* Effect.forEach(concurrent, (tid) => decode(tid));

        const timestamps = Arr.sort(
          Arr.map(parts, ({ timestamp }) => timestamp),
          Int64.Order,
        );

        expect(timestamps).toEqual([1000000n, 1000001n, 1000002n]);
        expect(new Set(Arr.map(parts, ({ clockId }) => clockId)).size).toBe(1);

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
