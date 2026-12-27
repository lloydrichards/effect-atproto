/**
 * Read public profile fields from a Bluesky AppView with {@link get}.
 *
 * ## Quickstart
 *
 * **Example** (Look up a handle)
 *
 * ```ts
 * import { Profile } from "@effect-atproto/bsky";
 *
 * const profile = Profile.get({
 *   origin: "https://public.api.bsky.app",
 *   actor: "bsky.app",
 * });
 * ```
 */

import { Syntax, Xrpc, XrpcClient } from "@effect-atproto/core";
import { type Effect, Schema } from "effect";
import { boundedString } from "./internal/text.js";

/**
 * Decode the account DID, handle and optional display text. Other AppView
 * fields, including viewer state, are omitted from the result.
 */
export const View = Schema.Struct({
  did: Syntax.Did,
  handle: Syntax.Handle,
  displayName: Schema.optionalKey(boundedString(640, 64)),
  description: Schema.optionalKey(boundedString(2560, 256)),
});

/**
 * The public fields decoded by {@link View}.
 */
export type View = typeof View.Type;

const getProfile = Xrpc.query("app.bsky.actor.getProfile", {
  params: Schema.Struct({ actor: Syntax.AtIdentifier }),
  output: Xrpc.json(View),
});

/**
 * Query an AppView by handle or DID using `XrpcClient.Client`.
 * Public reads require no session. For a DID lookup the returned DID
 * must match exactly or the call fails with `XrpcResponseError`. Handle
 * lookups rely on the AppView and do not verify account ownership.
 */
export function get(options: {
  readonly origin: string;
  readonly actor: Syntax.AtIdentifier;
}): Effect.Effect<View, XrpcClient.UnaryError<never>, XrpcClient.Client> {
  const { actor } = options;

  const view = Schema.is(Syntax.Did)(actor)
    ? View.check(
        Schema.makeFilter(({ did }) => did === actor, {
          description: "a profile for the requested DID",
        }),
      )
    : View;

  return XrpcClient.query(
    { ...getProfile, output: Xrpc.json(view) },
    {
      origin: options.origin,
      params: { actor },
    },
  );
}
