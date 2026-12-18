/**
 * Defines the handle lookup used by the local PDSes and browser OAuth client.
 */
import { Xrpc, XrpcBody } from "effect-atproto";
import { Schema } from "effect";

/**
 * Resolve an account handle to a DID. Verify the reverse mapping in the DID
 * document before using the result for authentication.
 */
export const resolveHandle = Xrpc.query("com.atproto.identity.resolveHandle", {
  params: Schema.Struct({ handle: Schema.String }),
  output: XrpcBody.json(Schema.Struct({ did: Schema.String })),
  errors: ["HandleNotFound"],
});
