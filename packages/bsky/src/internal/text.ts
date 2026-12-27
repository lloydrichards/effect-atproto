import { Iterable, Schema } from "effect";

const utf8 = new TextEncoder();
const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** @internal */
export const boundedString = (bytes: number, graphemes: number) =>
  Schema.String.check(
    Schema.makeFilter(
      (value) =>
        value.length <= bytes &&
        value.isWellFormed() &&
        utf8.encode(value).byteLength <= bytes &&
        Iterable.size(segments.segment(value)) <= graphemes,
      {
        description: `at most ${bytes} UTF-8 bytes and ${graphemes} graphemes`,
      },
    ),
  );
