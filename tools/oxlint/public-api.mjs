import { Array as Arr, Option } from "effect";
import ts from "typescript-ast";

function documentation(node) {
  const statement = ts.isVariableDeclaration(node) ? node.parent.parent : node;

  return Arr.findFirst(
    ts.getJSDocCommentsAndTags(statement),
    (doc) => ts.isJSDoc(doc) && !!doc.comment,
  );
}

function issue(node, message) {
  const source = node.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(node.getStart());

  return (
    source.fileName +
    ":" +
    (line + 1) +
    ": " +
    (node.name?.getText() ?? "default") +
    " " +
    message
  );
}

function derivedFrom(type, name) {
  if (!ts.isTypeQueryNode(type)) return false;
  const target = type.exprName;

  return (
    ts.isQualifiedName(target) &&
    target.left.getText() === name &&
    target.right.text === "Type"
  );
}

function matchesModel(checker, model, decoded) {
  const type = checker.getTypeAtLocation(model);
  const value = checker.getTypeOfSymbol(decoded);

  if (type === value) return true;

  // A named interface may extend its exact decoded type for declaration emit.
  const bases = checker.getBaseTypes(type);

  return (
    bases.length === 1 &&
    bases[0] === value &&
    checker.isTypeAssignableTo(value, type) &&
    checker.isTypeAssignableTo(type, value) &&
    type.getProperties().length === value.getProperties().length
  );
}

function schemaIssues(checker, symbol) {
  const value = symbol.valueDeclaration;

  if (!value || !ts.isVariableDeclaration(value)) return [];
  const schema = checker.getTypeAtLocation(value);

  // A decodeTo codec converts between representations of a separate model.
  if (
    !schema.getProperty("~effect/Schema/Schema") ||
    schema.symbol?.name === "decodeTo"
  )
    return [];

  const name = value.name.getText();
  const alias = symbol.declarations?.find(ts.isTypeAliasDeclaration);
  const model = symbol.declarations?.find(ts.isInterfaceDeclaration);
  const decoded = schema.getProperty("Type");

  const native = model && decoded && matchesModel(checker, model, decoded);

  const type = native ? model : alias;

  if (!type || (!native && !derivedFrom(type.type, name)))
    return [
      issue(value, "needs export type " + name + " = typeof " + name + ".Type"),
    ];

  const doc = documentation(type);

  if (Option.isNone(doc)) return [];
  const link = "{@link " + name + "}";

  const comment = doc.value.comment;

  return Arr.isArray(comment) &&
    Arr.some(
      comment,
      (part) => ts.isJSDocLink(part) && part.name?.getText() === name,
    )
    ? []
    : [issue(type, "must link to its schema with " + link)];
}

function declarationIssues(symbol, runtime) {
  const nodes = symbol.declarations ?? [];
  const signature = nodes.find(ts.isFunctionDeclaration);

  return Arr.flatMap(nodes, (node) => {
    if (ts.isFunctionDeclaration(node) && node !== signature) return [];

    if (
      !runtime &&
      !ts.isTypeAliasDeclaration(node) &&
      !ts.isInterfaceDeclaration(node) &&
      !ts.isClassDeclaration(node) &&
      !ts.isEnumDeclaration(node)
    )
      return [];

    return Option.isNone(documentation(node))
      ? [issue(node, "needs public JSDoc")]
      : [];
  });
}

// The module's value type omits type-only exports, including export type *.
// A later runtime export of the same symbol must still check the schema.
export function publicApiIssues(program, entries = program.getRootFileNames()) {
  const checker = program.getTypeChecker();
  const symbols = new Map();

  function collect(symbol, runtime) {
    if (symbols.has(symbol) && (symbols.get(symbol) || !runtime)) return;
    symbols.set(symbol, runtime);

    if (!symbol.valueDeclaration || !ts.isSourceFile(symbol.valueDeclaration))
      return;
    const namespace = checker.getTypeOfSymbol(symbol);

    for (const entry of checker.getExportsOfModule(symbol)) {
      const target =
        entry.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(entry)
          : entry;

      collect(target, runtime && !!namespace.getProperty(entry.name));
    }
  }

  const missing = Arr.flatMap(entries, (path) => {
    const source = program.getSourceFile(path);
    const root = source && checker.getSymbolAtLocation(source);

    if (!root) return [path + ": cannot read public module"];
    collect(root, true);

    return [];
  });

  const problems = Arr.flatMap([...symbols], ([symbol, runtime]) => {
    if (symbol.valueDeclaration && ts.isSourceFile(symbol.valueDeclaration))
      return [];

    const docs = declarationIssues(symbol, runtime);

    return runtime ? [...docs, ...schemaIssues(checker, symbol)] : docs;
  });

  return [...missing, ...problems];
}
