/**
 * Read public profile fields from a Bluesky AppView with {@link get}.
 *
 * ## Quickstart
 *
 * **Example** (Look up a handle)
 *
 * ```ts
 * import { Profile } from "@effect-atproto/bsky";
 * import { XrpcClient } from "@effect-atproto/core";
 *
 * const profile = XrpcClient.Client.use((client) =>
 *   Profile.get(client, { origin: "https://public.api.bsky.app", actor: "bsky.app" }),
 * );
 * ```
 */

import { Syntax, Xrpc, type XrpcClient } from "@effect-atproto/core";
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
 * Query an AppView by handle or DID. The caller supplies the HTTP client
 * and AppView origin. Public reads require no session.
 */
export function get(
  client: Pick<XrpcClient.Client, "query">,
  options: { readonly origin: string; readonly actor: Syntax.AtIdentifier },
): Effect.Effect<View, XrpcClient.UnaryError<never>> {
  return client.query(getProfile, {
    origin: options.origin,
    params: { actor: options.actor },
  });
}
