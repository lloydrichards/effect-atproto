/**
 * The signing callback contract required by the optional repository peer.
 * Keep this module type-only so using a key does not load the peer.
 */
/** Native signing callback used by SignedRepo.Keypair. */
export interface SigningKey {
  readonly sign: (bytes: Uint8Array) => Promise<Uint8Array>;
}
