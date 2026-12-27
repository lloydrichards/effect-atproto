/**
 * The signing callback contract required by the optional repository peer.
 * Keep this module type-only so using a key does not load the peer.
 */
/**
 * The account's repository signing key for staging writes on a
 * {@link SignedRepo.Snapshot}. The repository peer passes the canonical
 * unsigned commit bytes to `sign` and awaits the signature bytes.
 * The key's `did()` identifies the key separately from the account DID.
 */
export interface SigningKey {
  readonly did: () => string;
  readonly jwtAlg: string;
  readonly sign: (bytes: Uint8Array) => Promise<Uint8Array>;
}
