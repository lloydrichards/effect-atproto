import { Schema } from "effect";

/** @internal */
export const validEscapes = Schema.makeFilter(
  (value: string) => !/%(?![0-9A-Fa-f]{2})/.test(value),
  {
    description: "an AT URI authority with valid percent escapes",
  },
);
