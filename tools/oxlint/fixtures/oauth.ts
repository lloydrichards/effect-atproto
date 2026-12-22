import { Effect } from "effect";
import { InvalidGrantError } from "@atproto/oauth-provider/errors";

export function rejectGrant() {
  throw new InvalidGrantError("rejected");
}

export const task = Effect.sync(() => {
  throw new InvalidGrantError("rejected"); // expect boundary(typed-failure)
});

export function unrelated() {
  throw "rejected"; // expect boundary(typed-failure)
}
