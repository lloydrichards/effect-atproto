import { OAuthError, InvalidGrantError } from "@atproto/oauth-provider/errors";
import { Effect } from "effect";

export function reject() {
  throw new OAuthError("invalid_client");
}

export function wrongAdapter() {
  throw new InvalidGrantError("rejected"); // expect boundary(typed-failure)
}

export const task = Effect.sync(() => {
  throw new OAuthError("invalid_client"); // expect boundary(typed-failure)
});

export function elsewhere() {
  throw new OAuthError("invalid_client"); // expect boundary(typed-failure)
}
