import { String as Text } from "effect";
import ts from "typescript";

function findClass(source, name) {
  return source.statements.find(
    (node) => ts.isClassDeclaration(node) && node.name?.text === name,
  );
}

// Context.Service<Self, Contract>()("key") carries the operations on Contract.
function serviceContract(source, declaration) {
  const base = declaration.heritageClauses?.[0]?.types[0]?.expression;

  if (
    !base ||
    !ts.isCallExpression(base) ||
    !ts.isCallExpression(base.expression)
  ) {
    return undefined;
  }

  const factory = base.expression;

  if (factory.expression.getText(source) !== "Context.Service") {
    return undefined;
  }

  const contract = factory.typeArguments?.[1];

  if (!contract || ts.isTypeLiteralNode(contract)) return contract;

  if (!ts.isTypeReferenceNode(contract)) return undefined;

  const local = source.statements.find(
    (node) =>
      (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) &&
      node.name.text === contract.typeName.getText(source),
  );

  return local && ts.isTypeAliasDeclaration(local) ? local.type : local;
}

function section(member, signature) {
  const description = ts.getTextOfJSDocComment(member.jsDoc?.[0]?.comment);
  const heading = `### ${member.name.text}`;

  const prose = description ? `\n\n${description}` : "";

  return `${heading}${prose}\n\n\`\`\`ts\n${signature}\n\`\`\``;
}

function layerOf(declaration) {
  return declaration?.members.find((node) => node.name?.text === "layer");
}

export function serviceMembers(source, name, declarationSource) {
  const declaration = findClass(source, name);
  const contract = declaration && serviceContract(source, declaration);

  if (!contract?.members) return "";

  const sections = contract.members.map((member) => {
    const { character } = source.getLineAndCharacterOfPosition(
      member.getStart(source),
    );

    const signature = member
      .getText(source)
      .replaceAll("\n" + Text.repeat(" ", character), "\n");

    return section(member, signature);
  });

  // Docgen covers static methods. For properties, use the emitted Layer type.
  const layer = layerOf(declaration);

  if (layer && !ts.isMethodDeclaration(layer)) {
    const emitted =
      declarationSource && layerOf(findClass(declarationSource, name));

    const signature = emitted?.getText(declarationSource) ?? `${name}.layer`;

    sections.push(section(layer, signature));
  }

  return sections.join("\n\n");
}
