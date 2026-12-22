import { Secp256k1Keypair } from "@atproto/crypto";
import { Data, Effect } from "effect";

class KeyCreationError extends Data.TaggedError("KeyCreationError")<{
  readonly cause: unknown;
}> {}

export const signingKeypair = Effect.tryPromise({
  try: () => Secp256k1Keypair.create(),
  catch: (cause) => new KeyCreationError({ cause }),
});
