import type { ESTree, SourceCode } from "@oxlint/plugins";
import { keyName, resolveIdentifier } from "./effect-modules.ts";
import { memberWritten, resolveConst, wrapped } from "./static-values.ts";

/** Resolve a field selection or a simple const destructuring, respecting shadowing. */
export function selection(source: SourceCode, node: ESTree.Expression) {
  if (node.type === "MemberExpression") {
    if (node.computed && node.property.type !== "Literal") return;
    return { object: node.object, key: keyName(node.property) };
  }
  if (node.type !== "Identifier") return;
  const def = resolveIdentifier(source, node)?.defs[0];
  if (def?.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const" ||
    def.node.type !== "VariableDeclarator" || def.node.id.type !== "ObjectPattern" || !def.node.init) return;
  for (const p of def.node.id.properties) {
    if (p.type === "Property" && (!p.computed || p.key.type === "Literal") &&
      p.value.type === "Identifier" && p.value.name === node.name) {
      return { object: def.node.init, key: keyName(p.key) };
    }
  }
}

/** Last write wins. Null means absent, undefined means an unknown write might supply this field. */
export function staticField(source: SourceCode, object: ESTree.Expression, key: string, before: number,
  seen = new Set<ESTree.Node>()): ESTree.Expression | null | undefined {
  const value = resolveConst(source, object);
  if (value.type !== "ObjectExpression" || seen.has(value)) return;
  seen.add(value);
  const owner = wrapped(value).parent;
  if (owner?.type === "VariableDeclarator" && owner.id.type === "Identifier" &&
    memberWritten(source, owner.id, before)) return;
  for (let i = value.properties.length - 1; i >= 0; i--) {
    const p = value.properties[i];
    if (p.type === "SpreadElement") {
      const field = staticField(source, p.argument, key, p.range[0], seen);
      if (field !== null) return field;
      continue;
    }
    if (p.computed && p.key.type !== "Literal") return;
    if (keyName(p.key) === key) return p.value;
  }
  return null;
}

export function resolveValue(source: SourceCode, expression: ESTree.Expression): ESTree.Expression {
  let value = resolveConst(source, expression);
  const seen = new Set<ESTree.Node>();
  while (!seen.has(value)) {
    seen.add(value);
    const field = selection(source, value);
    if (!field?.key) break;
    const next = staticField(source, field.object, field.key, value.range[0]);
    if (!next) break;
    value = resolveConst(source, next);
  }
  return value;
}
