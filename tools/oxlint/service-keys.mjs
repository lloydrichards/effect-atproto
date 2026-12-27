import { Array as Arr, Context, Effect, String as Text } from "effect";
import ts from "typescript-ast";

const factories = ["Service", "Reference"];

const members = (prefix) => Arr.map(factories, (key) => prefix + "." + key);

function constructors(statement) {
  if (!ts.isImportDeclaration(statement)) return [];

  const source = statement.moduleSpecifier.text;
  const bindings = statement.importClause?.namedBindings;

  if (!bindings || statement.importClause.isTypeOnly) return [];

  if (ts.isNamespaceImport(bindings)) {
    if (source === "effect") return members(bindings.name.text + ".Context");

    return source === "effect/Context" ? members(bindings.name.text) : [];
  }

  return Arr.flatMap(bindings.elements, (binding) => {
    if (binding.isTypeOnly) return [];

    const name = (binding.propertyName ?? binding.name).text;

    if (source === "effect" && name === "Context")
      return members(binding.name.text);

    return source === "effect/Context" && factories.includes(name)
      ? [binding.name.text]
      : [];
  });
}

function factoryName(node) {
  if (ts.isPropertyAccessExpression(node))
    return factoryName(node.expression) + "." + node.name.text;

  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  )
    return factoryName(node.expression) + "." + node.argumentExpression.text;

  if (ts.isParenthesizedExpression(node)) return factoryName(node.expression);

  return ts.isIdentifier(node) ? node.text : "";
}

function declarations(statement) {
  if (ts.isClassDeclaration(statement))
    return [{ name: statement.name?.text ?? "default", value: statement }];

  if (!ts.isVariableStatement(statement)) return [];

  return Arr.flatMap(
    statement.declarationList.declarations,
    ({ name, initializer }) =>
      initializer && ts.isIdentifier(name)
        ? [{ name: name.text, value: ts.skipOuterExpressions(initializer) }]
        : [],
  );
}

export function serviceKeys(path, source) {
  if (!Text.includes(source, "effect") || !/Service|Reference/u.test(source))
    return [];

  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const names = new Set(Arr.flatMap(file.statements, constructors));

  if (names.size === 0) return [];

  return Arr.flatMap(
    Arr.flatMap(file.statements, declarations),
    ({ name, value }) => {
      const parent = ts.isClassLike(value)
        ? ts.getClassExtendsHeritageElement(value)?.expression
        : value;

      if (!parent) return [];

      const call = ts.skipOuterExpressions(parent);

      if (!ts.isCallExpression(call) || call.arguments.length === 0) return [];

      const ctor = ts.isCallExpression(call.expression)
        ? call.expression.expression
        : call.expression;

      if (!names.has(factoryName(ctor))) return [];

      const arg = call.arguments.at(0);
      const key = arg && ts.isStringLiteralLike(arg) ? arg.text : "";

      const line =
        file.getLineAndCharacterOfPosition(call.getStart(file)).line + 1;

      return [
        { path, owner: path + "#" + name, location: path + ":" + line, key },
      ];
    },
  );
}

export function checkServiceKeys(current, previous) {
  const base = new Map(Arr.map(previous, ({ owner, key }) => [owner, key]));
  const owners = new Map();

  return Arr.flatMap(current, ({ owner, location, key }) => {
    if (Text.trim(key) === "")
      return [location + ": Give the service a stable nonempty literal key."];

    const first = owners.get(key);
    const original = base.get(owner);

    if (first)
      return [
        `${location}: Duplicate Context key ${key} first used at ${first}`,
      ];

    owners.set(key, location);

    return original && original !== key
      ? [`${location}: Preserve Context key ${original} for ${owner}`]
      : [];
  });
}

function isRequiredKey(type) {
  return (
    type.getProperty(Context.ServiceTypeId) &&
    !type.getProperty("~effect/Context/Reference")
  );
}

// Oxlint sees local service classes. Resolve imported implementations and
// explicit Store["Service"] or typeof Store.Service projections here.
function serviceType(checker, annotation) {
  if (
    ts.isIndexedAccessTypeNode(annotation) &&
    ts.isLiteralTypeNode(annotation.indexType) &&
    annotation.indexType.literal.text === "Service" &&
    isRequiredKey(checker.getTypeAtLocation(annotation.objectType))
  )
    return annotation.objectType.getText();

  if (
    ts.isTypeQueryNode(annotation) &&
    ts.isQualifiedName(annotation.exprName) &&
    annotation.exprName.right.text === "Service" &&
    isRequiredKey(checker.getTypeAtLocation(annotation.exprName.left))
  )
    return annotation.exprName.left.getText();

  const type = checker.getTypeAtLocation(annotation);

  const implementation =
    type.aliasSymbol?.name === "Pick" ? type.aliasTypeArguments?.[0] : type;

  const symbol = implementation?.getSymbol();

  if (
    !symbol?.valueDeclaration ||
    implementation.getProperty(Context.ServiceTypeId)
  )
    return undefined;

  const key = checker.getTypeOfSymbol(symbol);

  return isRequiredKey(key) ? symbol.name : undefined;
}

export function serviceParameters(program, paths) {
  const checker = program.getTypeChecker();
  const issues = [];

  function visit(node) {
    ts.forEachChild(node, visit);

    if (!ts.isParameter(node) || !node.type) return;
    const fn = node.parent;

    if (!fn.body) return;
    const service = serviceType(checker, node.type);

    if (!service) return;

    // For Effect.fn and fnUntraced the wrapper returns the operation.
    // Ignore inline callbacks (e.g. Service.use) and plain layer factories.
    const parent = fn.parent;

    const operation =
      ts.isCallExpression(parent) && parent.arguments[0] === fn ? parent : fn;

    if (
      !ts.isFunctionDeclaration(operation) &&
      !ts.isVariableDeclaration(operation.parent)
    )
      return;
    const signatures = checker.getTypeAtLocation(operation).getCallSignatures();

    if (
      !Arr.some(signatures, (sig) =>
        sig.getReturnType().getProperty(Effect.TypeId),
      )
    )
      return;

    const file = node.getSourceFile();
    const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    issues.push(
      `${file.fileName}:${line}: no-service-parameters: Resolve ${service} through Effect requirements. Provide the intended instance at the caller's boundary.`,
    );
  }

  for (const path of paths) {
    const file = program.getSourceFile(path);

    if (file) visit(file);
  }

  return issues;
}
