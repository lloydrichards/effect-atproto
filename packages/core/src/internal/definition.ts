import { type Schema, SchemaAST } from "effect";

// Synchronous descriptor constructors reject programmer mistakes before a
// Layer exists. Preserve their public TypeError contract at this boundary.
/** @internal */
export function invalidDefinition(message: string): never {
  throw new TypeError(message);
}

/** @internal */
export function requireField(schema: Schema.Top, name: string) {
  if (
    SchemaAST.isOptional(schema.ast) ||
    SchemaAST.isOptional(SchemaAST.toEncoded(schema.ast))
  )
    invalidDefinition(`A custom ${name} must be required.`);
}
