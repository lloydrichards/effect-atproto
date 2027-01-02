import { Predicate, Schema } from "effect";
import { hasLinkMarker } from "./cid.js";

/** @internal */
export const ObjectInput = Schema.declare(Predicate.isObject);

const InputMap = ObjectInput.check(
  Schema.makeFilter(
    (value) => {
      const prototype: unknown = Object.getPrototypeOf(value);

      return (
        (prototype === Object.prototype || prototype === null) &&
        !hasLinkMarker(value)
      );
    },
    { message: "Expected an AT Protocol data map." },
  ),
);

/** @internal */
export const isMap = Schema.is(InputMap);

/**
 * Reject unpaired surrogates before TextEncoder replaces them with U+FFFD.
 * @internal
 */
export const Text = Schema.String.check(
  Schema.isPattern(/^[^\uD800-\uDFFF]*$/u),
);

/** @internal */
export const isText = Schema.is(Text);
