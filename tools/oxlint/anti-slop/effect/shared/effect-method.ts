import type { ESTree, SourceCode } from "@oxlint/plugins";

import { resolveVariable } from "../../shared/scope.ts";
import { isStringLiteral, propertyName } from "./tagged-values.ts";
import { selection } from "./static-fields.ts";
import { resolveConst } from "./static-values.ts";

const importBinding = (sourceCode: SourceCode, node: ESTree.Expression) => {
  if (node.type !== "Identifier") return undefined;
  const binding = resolveVariable(sourceCode, node)?.defs[0];

  if (binding?.type !== "ImportBinding" || binding.parent?.type !== "ImportDeclaration") {
    return undefined;
  }

  // Resolve the private workspace and Bluesky's package import like the distributed SDK.
  const path = binding.parent.source.value;
  const source = path === "#core" ? "effect-atproto" : path.replace(/^@effect-atproto\/core(?=\/|$)/, "effect-atproto");
  return { source, specifier: binding.node };
};

const importedName = (specifier: ESTree.Node) => {
  if (specifier.type !== "ImportSpecifier") return undefined;
  const { imported } = specifier;

  return imported.type === "Literal" ? imported.value : imported.name;
};

export const memberName = (member: ESTree.MemberExpression) => {
  if (member.computed) {
    return isStringLiteral(member.property) ? member.property.value : undefined;
  }

  return member.property.type === "Identifier" ? member.property.name : undefined;
};

export const isEffectModule = (
  sourceCode: SourceCode,
  expression: ESTree.Expression,
  moduleName: string,
) => {
  const split = moduleName.lastIndexOf("/");
  const barrel = split < 0 ? "effect" : "effect/" + moduleName.slice(0, split);
  const name = moduleName.slice(split + 1);
  if (expression.type === "MemberExpression" && memberName(expression) === name) {
    const binding = importBinding(sourceCode, expression.object);

    return binding?.source === barrel && binding.specifier.type === "ImportNamespaceSpecifier";
  }

  const binding = importBinding(sourceCode, expression);

  return (
    (binding?.source === barrel && importedName(binding.specifier) === name) ||
    (binding?.source === `effect/${moduleName}` &&
      binding.specifier.type === "ImportNamespaceSpecifier")
  );
};

export const effectMethod = (
  sourceCode: SourceCode,
  callee: ESTree.Expression,
  moduleName = "Effect",
) => {
  const field = selection(sourceCode, callee);
  if (field && isEffectModule(sourceCode, resolveConst(sourceCode, field.object), moduleName)) {
    return field.key ?? undefined;
  }

  const binding = importBinding(sourceCode, callee);

  return binding?.source === `effect/${moduleName}` ? importedName(binding.specifier) : undefined;
};

/** The data-first pipe function from the barrel or the Function module. */
export function isEffectPipe(source: SourceCode, callee: ESTree.Expression) {
  const binding = importBinding(source, callee);
  return (binding?.source === "effect" && importedName(binding.specifier) === "pipe")
    || effectMethod(source, callee, "Function") === "pipe";
}

export function xrpcClientMember(source: SourceCode, node: ESTree.Expression) {
  const field = selection(source, node);
  if (field) {
    const owner = resolveConst(source, field.object);
    const binding = importBinding(source, owner);
    if (binding?.source === "effect-atproto" && importedName(binding.specifier) === "XrpcClient")
      return field.key;
    if (binding?.source === "effect-atproto/XrpcClient" && binding.specifier.type === "ImportNamespaceSpecifier")
      return field.key;
    const module = selection(source, owner);
    if (module?.key === "XrpcClient" && isAtprotoNamespace(source, module.object)) return field.key;
  }
  const binding = importBinding(source, node);
  return binding?.source === "effect-atproto/XrpcClient" ? importedName(binding.specifier) : undefined;
}

function isAtprotoNamespace(source: SourceCode, expression: ESTree.Expression) {
  const pkg = importBinding(source, resolveConst(source, expression));
  return pkg?.source === "effect-atproto" && pkg.specifier.type === "ImportNamespaceSpecifier";
}

// const { XrpcServer: { error: fail } } = Atproto
function nestedXrpcError(source: SourceCode, callee: ESTree.Expression) {
  if (callee.type !== "Identifier") return false;
  const def = resolveVariable(source, callee)?.defs[0];
  if (def?.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const" ||
      def.node.type !== "VariableDeclarator" || def.node.id.type !== "ObjectPattern" ||
      !def.node.init || !isAtprotoNamespace(source, def.node.init)) return false;
  return def.node.id.properties.some(server => server.type === "Property" &&
    propertyName(server) === "XrpcServer" && server.value.type === "ObjectPattern" &&
    server.value.properties.some(field => field.type === "Property" &&
      propertyName(field) === "error" && field.value.type === "Identifier" && field.value.name === callee.name));
}

export function isXrpcError(source: SourceCode, callee: ESTree.Expression) {
  const field = selection(source, callee);
  if (!field) {
    const binding = importBinding(source, callee);
    return (binding?.source === "effect-atproto/XrpcServer" && importedName(binding.specifier) === "error")
      || nestedXrpcError(source, callee);
  }
  if (field.key !== "error") return false;
  const receiver = resolveConst(source,field.object);
  const server = selection(source,receiver);
  if (server?.key === "XrpcServer") {
    return isAtprotoNamespace(source, server.object);
  }
  const binding = importBinding(source,receiver);
  if (!binding) return false;
  return (binding.source === "effect-atproto" && importedName(binding.specifier) === "XrpcServer")
    || (binding.specifier.type === "ImportNamespaceSpecifier" && /\/XrpcServer(?:\.js)?$/.test(binding.source));
}
