// Synchronous descriptor constructors reject programmer mistakes before a
// Layer exists. Preserve their public TypeError contract at this boundary.
/** @internal */
export function invalidDefinition(message: string): never {
  throw new TypeError(message);
}
