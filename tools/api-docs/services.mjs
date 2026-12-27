import { Array as Arr, String as Text } from "effect";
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

// Explain referenced call types in place. XrpcTypes has no public entry point.
export function callTypes(member, checker) {
  const notes = new Map();

  function visit(node) {
    if (ts.isBlock(node)) return;

    if (ts.isTypeReferenceNode(node)) {
      const symbol = checker.getSymbolAtLocation(node.typeName);

      const target =
        symbol?.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(symbol)
          : symbol;

      const file = target?.declarations?.[0]?.getSourceFile().fileName;

      if (file?.endsWith("/XrpcTypes.ts")) {
        const text = ts.displayPartsToString(
          target.getDocumentationComment(checker),
        );

        notes.set(node.typeName.getText(), Text.replaceAll(text, "\n", " "));
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(member);

  if (!notes.size) return "";

  const bullets = Arr.map(
    [...notes],
    ([name, text]) => "- `" + name + "` — " + text,
  );

  return "**Types in this signature**\n\n" + Arr.join(bullets, "\n");
}

function section(member, signature, checker, srcLink) {
  const description = ts.getTextOfJSDocComment(member.jsDoc?.[0]?.comment);
  const source = member.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(member.getStart());

  const href = srcLink + source.fileName.split("/").at(-1) + "#L" + (line + 1);

  const lines = [
    "### " + member.name.text,
    description && Text.replace(description, /\{@link\s+([^}]+)\}/gu, "`$1`"),
    "**Signature**",
    "```ts\n" + signature + "\n```",
    callTypes(member, checker),
    "[Source](" + href + ")",
  ];

  return Arr.join(Arr.filter(lines, Boolean), "\n\n");
}

function layerProperties(declaration) {
  return (
    declaration?.members.filter(
      (node) =>
        ts.isPropertyDeclaration(node) &&
        /^layer(?:[A-Z]|$)/u.test(node.name.text),
    ) ?? []
  );
}

// Interfaces for acquired and session-bound clients carry their own method docs.
export function isOperationInterface(node, checker) {
  return (
    ts.isInterfaceDeclaration(node) &&
    node.members.length > 0 &&
    Arr.every(
      node.members,
      (member) =>
        ts.isPropertySignature(member) &&
        member.type &&
        checker.getTypeFromTypeNode(member.type).getCallSignatures().length > 0,
    )
  );
}

export function serviceMembers(
  source,
  item,
  declarationSource,
  { checker, srcLink },
) {
  const { name, title } = item;
  const declaration = findClass(source, name);

  const contract = declaration
    ? serviceContract(source, declaration)
    : title.endsWith("(interface)") &&
      source.statements.find(
        (node) =>
          node.name?.text === name && isOperationInterface(node, checker),
      );

  if (!contract?.members) return "";

  const sections = contract.members.map((member) => {
    const { character } = source.getLineAndCharacterOfPosition(
      member.getStart(source),
    );

    const signature = member
      .getText(source)
      .replaceAll("\n" + Text.repeat(" ", character), "\n");

    return section(member, signature, checker, srcLink);
  });

  // Docgen covers static methods. For properties, use the emitted Layer type.
  const layers = Arr.map(layerProperties(declaration), (layer) => {
    const emitted =
      declarationSource &&
      layerProperties(findClass(declarationSource, name)).find(
        (property) => property.name.text === layer.name.text,
      );

    if (!emitted) throw new Error("Missing layer signature for " + name);

    const signature = emitted.getText(declarationSource);

    return section(layer, signature, checker, srcLink);
  });

  return Arr.join([...sections, ...layers], "\n\n");
}
