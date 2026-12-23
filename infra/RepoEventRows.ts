import { Schema } from "effect";

/** PDS and Relay logs both store a positive sequence and a CBOR frame. */
export const decodeEventRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      seq: Schema.Int.check(Schema.isGreaterThan(0)),
      body: Schema.Uint8Array,
    }),
  ),
);

/** MAX returns one row. The stores use zero for an empty event log. */
export const decodeEventTip = Schema.decodeUnknownEffect(
  Schema.Tuple([
    Schema.Struct({ seq: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  ]),
);
