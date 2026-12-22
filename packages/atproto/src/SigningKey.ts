/**
 * The signing callback contract required by the optional repository peer.
 * Keep this module type-only so using a key does not load the peer.
 */
/**
 * A repository key provider. Sign receives the canonical unsigned commit
 * bytes and performs the AT Protocol signature operation.
 */
export interface SigningKey {
  readonly did: () => string;
  readonly jwtAlg: string;
  readonly sign: (bytes: Uint8Array) => Promise<Uint8Array>;
}
