import { Secp256k1Keypair } from "@atproto/crypto";
import { SignedRepo, type Syntax } from "@effect-atproto/core";
import { Context, Data, Effect, Layer } from "effect";

class KeyCreationError extends Data.TaggedError("KeyCreationError")<{
  readonly cause: unknown;
}> {}

export const signingKeypair = Effect.tryPromise({
  try: () => Secp256k1Keypair.create(),
  catch: (cause) => new KeyCreationError({ cause }),
});

export const signingService = (
  accountDid: Syntax.Did,
  keypair: Secp256k1Keypair,
) =>
  Layer.build(SignedRepo.Signer.layerFromKeypair({ accountDid, keypair })).pipe(
    Effect.map(Context.get(SignedRepo.Signer)),
    Effect.scoped,
  );
