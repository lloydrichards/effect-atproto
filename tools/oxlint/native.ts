import ts from "typescript-ast";
import { Array as Arr, String as Text } from "effect";
import { fail } from "./scan.mjs";

// Oxlint owns detection and scope resolution. Use the reported position only
// to identify the syntax that triggered the native diagnostic.
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const sources = new Map<
  string,
  { source: ts.SourceFile; bytes: Uint8Array; bom: number }
>();

function sourceFor(file: string) {
  const cached = sources.get(file);

  if (cached) return cached;
  const text = ts.sys.readFile(file);

  if (text === undefined) return fail("Cannot read " + file);

  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

  const bytes = encoder.encode(text);

  // TypeScript strips the UTF-8 BOM. Oxlint includes it in absolute byte offsets.
  const bom = (ts.sys.getFileSize?.(file) ?? bytes.length) - bytes.length;

  if (bom !== 0 && bom !== 3) return fail("Expected UTF-8 source in " + file);
  const entry = { source, bytes, bom };

  sources.set(file, entry);

  return entry;
}

function at(node: ts.Node, offset: number): ts.Node {
  return (
    ts.forEachChild(node, (child) =>
      child.getStart() <= offset && offset < child.end
        ? at(child, offset)
        : undefined,
    ) ?? node
  );
}

function owner(node: ts.Node) {
  let result = "";

  for (let n = node; !ts.isSourceFile(n); n = n.parent) {
    if (
      (ts.isVariableDeclaration(n) ||
        ts.isFunctionDeclaration(n) ||
        ts.isMethodDeclaration(n) ||
        ts.isPropertySignature(n) ||
        ts.isInterfaceDeclaration(n)) &&
      n.name &&
      ts.isIdentifier(n.name)
    )
      result = result ? n.name.text + "." + result : n.name.text;
  }

  return result;
}

const compact = (node: ts.Node) => Text.replace(node.getText(), /\s+/gu, " ");

function asyncName(node: ts.Node) {
  const fn = ts.findAncestor(node, ts.isFunctionLike);

  if (!fn) return undefined;

  if (fn.name) return owner(fn);
  const parent = fn.parent;

  if (!ts.isCallExpression(parent)) return owner(fn);
  const first = parent.arguments.at(0);
  const api = Text.replace(compact(parent.expression), / \./gu, ".");

  if (first && ts.isStringLiteral(first)) return api + " " + first.text;

  if (api === "beforeEach") {
    const suite = ts.findAncestor(parent.parent, ts.isCallExpression);

    return (
      (suite?.arguments[0]?.getText() ?? "") +
      " " +
      api +
      "(" +
      Arr.join(
        Arr.map(fn.parameters, (param) => param.name.getText()),
        ", ",
      ) +
      ")"
    );
  }

  const input = first && ts.isIdentifier(first) ? "(" + first.text + ")" : "";

  return Text.trim(owner(fn) + " " + api + input);
}

function host(node: ts.Node) {
  const query = ts.findAncestor(node, ts.isTypeQueryNode);

  if (query) return query.getText();

  let expression = node;

  while (
    ts.isPropertyAccessExpression(expression.parent) &&
    expression.parent.expression === expression
  )
    expression = expression.parent;
  const use = expression.parent;
  const name = expression.getText();

  if (ts.isPropertyAccessExpression(use) && use.name === node)
    return use.getText() + " property";

  if (ts.isCallExpression(use) || ts.isNewExpression(use)) {
    if (use.expression !== expression) return use.getText();

    if (name === "fetch" || name === "Bun.file" || name === "fetch.preconnect")
      return name + "(" + (use.arguments?.[0]?.getText() ?? "") + ")";

    return name + "()";
  }

  return name;
}

function nativeOperation(file: string, rule: string, offset: number) {
  const { source, bytes, bom } = sourceFor(file);

  // TS-Go measures the decoded text. Native Oxlint rules count the BOM too.
  const typeAware =
    Text.startsWith(rule, "effecttsgo/") ||
    rule === "typescript/no-unsafe-type-assertion";

  const end = typeAware ? offset : offset - bom;
  const node = at(source, decoder.decode(bytes.subarray(0, end)).length);

  switch (rule) {
    case "effecttsgo/node-builtin-import":
      return compact(ts.findAncestor(node, ts.isImportDeclaration) ?? node);
    case "effecttsgo/async-function":
      return asyncName(node);
    case "typescript/no-unsafe-type-assertion":
      return compact(ts.findAncestor(node, ts.isAsExpression) ?? node);
    case "typescript/no-restricted-types":
      return (
        owner(node) +
        ": " +
        (ts.findAncestor(node, ts.isPropertySignature)?.getText() ?? "")
      );
    case "eslint/no-await-in-loop": {
      const awaited = ts.findAncestor(node, ts.isAwaitExpression)?.expression;

      if (!awaited || !ts.isCallExpression(awaited)) return undefined;
      const loop = ts.findAncestor(node, ts.isForOfStatement);

      const name = Text.replace(compact(awaited.expression), / \./gu, ".");
      const first = awaited.arguments.at(0);
      const target = first && ts.isIdentifier(first) ? first.text : "";

      return (
        (loop?.initializer.getText() ?? "poll") +
        ": " +
        name +
        (target ? "(" + target + ")" : "")
      );
    }

    case "eslint/no-restricted-globals":
    case "effecttsgo/global-fetch":
      return owner(node) + ": " + host(node);
    default:
      return undefined;
  }
}

interface Finding {
  readonly filename: string;
  readonly code?: string;
  readonly labels: ReadonlyArray<{
    readonly span: {
      readonly line: number;
      readonly column: number;
      readonly offset: number;
    };
  }>;
}

interface Site {
  readonly file: string;
  readonly rule: string;
  readonly reason: string;
  readonly operations: ReadonlyArray<string>;
}

// Consume each approved site once. Positions locate the syntax and are never stored as permissions.
export function verifyNative(
  sites: ReadonlyArray<Site>,
  diagnostics: ReadonlyArray<Finding>,
) {
  return Arr.flatMap(sites, ({ file, rule, reason, operations }) => {
    const remaining = new Set(operations);

    if (
      !Text.trim(reason) ||
      remaining.size === 0 ||
      remaining.size !== operations.length
    )
      fail("Invalid native permissions in " + file + " for " + rule);

    const code = Text.replace(rule, /^([^/]+)\/(.+)$/u, "$1($2)");

    const findings = Arr.filter(
      diagnostics,
      (d) => d.filename === file && d.code === code,
    );

    const hits = Arr.map(findings, (finding) => {
      const span = finding.labels.at(0)?.span;

      if (!span) return fail("Missing location in " + file);

      const { line, column } = span;
      const name = nativeOperation(file, rule, span.offset);

      if (!name || !remaining.delete(name))
        return fail(
          file +
            ":" +
            line +
            " " +
            rule +
            " unapproved or repeated operation " +
            (name ?? "(unknown)"),
        );

      return { file, rule, name, reason, lines: [line], column };
    });

    if (remaining.size)
      fail(
        file +
          " unused " +
          rule +
          " permissions " +
          Arr.join(Arr.fromIterable(remaining), ", "),
      );

    return hits;
  });
}
