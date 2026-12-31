import { Secp256k1Keypair } from "@atproto/crypto";

// Disposable keys shared only by the test process and its child.
export const crashAccounts = [
  {
    did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa",
    key: new Secp256k1Keypair(new Uint8Array(32).fill(1), false),
  },
  {
    did: "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb",
    key: new Secp256k1Keypair(new Uint8Array(32).fill(2), false),
  },
] as const;

export const crashKey = "3jui7kd2z2y2e";
