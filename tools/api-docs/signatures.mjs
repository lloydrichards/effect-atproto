import { callTypes, isOperationInterface } from "./services.mjs";
import { Array as Arr, String as Text } from "effect";
import ts from "typescript";

// Include local payload types such as ResponseDetails and RemoteReason alongside
// the public error. They describe fields, but are not SDK imports.
function taggedError(declaration) {
  const source = declaration.getSourceFile();

  const local = Arr.filter(
    source.statements,
    (item) =>
      (ts.isTypeAliasDeclaration(item) || ts.isInterfaceDeclaration(item)) &&
      !(ts.getCombinedModifierFlags(item) & ts.ModifierFlags.Export),
  );

  const types = new Map(Arr.map(local, (item) => [item.name.text, item]));
  const definitions = [];

  function collect(node) {
    if (ts.isTypeReferenceNode(node)) {
      const name = node.typeName.getText();
      const type = types.get(name);

      if (type) {
        types.delete(name);
        definitions.push(type.getText());
        collect(type);
      }
    }

    ts.forEachChild(node, collect);
  }

  const base = declaration.heritageClauses[0];
  collect(base);

  const header = source.text.slice(declaration.getStart(), base.end);

  return Arr.join([header + " {}", ...definitions], "\n\n");
}

function isOperationSignature(item) {
  return (
    ts.isFunctionDeclaration(item) ||
    (ts.isTypeAliasDeclaration(item) && ts.isFunctionTypeNode(item.type))
  );
}

function decodedType(declaration, checker) {
  const type = checker.getTypeFromTypeNode(declaration.type);

  const node = checker.typeToTypeNode(
    type,
    declaration,
    ts.NodeBuilderFlags.NoTruncation |
      ts.NodeBuilderFlags.InTypeAlias |
      ts.NodeBuilderFlags.MultilineObjectLiterals,
  );

  const typeText = ts
    .createPrinter()
    .printNode(ts.EmitHint.Unspecified, node, declaration.getSourceFile());

  return Text.replaceAll(
    typeText,
    'import("effect/Brand").Brand<',
    "Brand.Brand<",
  );
}

export function expandSignature(section, symbol, checker) {
  const operation = symbol.declarations.find(isOperationSignature);

  if (operation) {
    const notes = callTypes(operation, checker);

    return notes
      ? section.body.replace(
          "\n\n[Source]",
          () => "\n\n" + notes + "\n\n[Source]",
        )
      : section.body;
  }

  const declaration = symbol.declarations.find(
    (item) =>
      (ts.isTypeAliasDeclaration(item) &&
        section.title.includes("(type alias)")) ||
      (ts.isClassDeclaration(item) && section.title.includes("(class)")) ||
      (section.title.endsWith("(interface)") &&
        isOperationInterface(item, checker)),
  );

  if (!declaration) return section.body;

  let signature;

  if (
    ts.isClassDeclaration(declaration) &&
    Text.startsWith(
      declaration.heritageClauses?.[0]?.getText() ?? "",
      "extends Data.TaggedError(",
    )
  ) {
    signature = taggedError(declaration);
  } else if (ts.isInterfaceDeclaration(declaration)) {
    // Service members have their own sections. Keep their examples out of the signature.
    signature = ts
      .createPrinter({ removeComments: true })
      .printNode(
        ts.EmitHint.Unspecified,
        declaration,
        declaration.getSourceFile(),
      );
  } else if (
    ts.isTypeAliasDeclaration(declaration) &&
    declaration.type.getText() === `typeof ${section.name}.Type`
  ) {
    const resolved = decodedType(declaration, checker);

    if (
      resolved === "any" ||
      resolved === section.name ||
      Text.includes(resolved, "import(")
    ) {
      throw new Error("Unresolved decoded type for " + section.name);
    }

    signature = `type ${section.name} = ${resolved}`;
  } else {
    return section.body;
  }

  const fence = /\*\*Signature\*\*\n\n(`{3,})ts\n[\s\S]*?\n\1/u;

  if (!fence.test(section.body))
    throw new Error("Missing signature for " + section.title);

  return section.body.replace(
    fence,
    () => "**Signature**\n\n```ts\n" + signature + "\n```",
  );
}
