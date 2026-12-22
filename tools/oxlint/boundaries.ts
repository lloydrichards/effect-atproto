import {
  defineRule,
  eslintCompatPlugin,
  type ESTree,
  type SourceCode,
} from "@oxlint/plugins";
import { Array as Arr, String as Text } from "effect";
import { effectMethod } from "./anti-slop/effect/shared/effect-method.ts";
import { isStringLiteral } from "./anti-slop/effect/shared/tagged-values.ts";
import { resolveVariable } from "./anti-slop/shared/scope.ts";

const bridges = new Set(["try", "promise", "tryPromise"]);

const mappers = new Set([
  "failSync",
  "mapError",
  "catch",
  "catchTag",
  "catchIf",
]);

function nested(sourceCode: SourceCode, node: ESTree.Node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "TSTypeQuery") return false;

    if (parent.type !== "CallExpression" || parent.callee === node) continue;

    const { callee } = parent;

    const target = callee.type === "CallExpression" ? callee.callee : callee;

    if (
      effectMethod(sourceCode, target) ||
      effectMethod(sourceCode, target, "Stream") ||
      effectMethod(sourceCode, target, "Layer")
    )
      return true;
  }

  return false;
}

const interop = defineRule({
  meta: {
    type: "problem",
    schema: [
      {
        type: "array",
        items: {
          type: "string",
          enum: ["try", "tryPromise", "promise", "run"],
        },
      },
    ],
    messages: {
      bridge:
        "Keep Effect.{{method}} at a foreign adapter. Use Schema or a typed Effect service here.",
      runner: "Run the Effect at the entry point or outer test boundary.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    const [allowed] = context.options;

    const permits = (name: string) =>
      Arr.isArray(allowed) && Arr.contains(allowed, name);

    const entry = () =>
      permits("run") || /\.test\.[cm]?[jt]sx?$/u.test(context.filename);

    function check(node: ESTree.Node, method: string | undefined) {
      if (!method) return;

      if (bridges.has(method)) {
        if (permits(method)) return;

        context.report({ node, messageId: "bridge", data: { method } });

        return;
      }

      if (!Text.startsWith(method, "run")) return;

      if (entry() && !nested(sourceCode, node)) return;

      context.report({ node, messageId: "runner" });
    }

    return {
      MemberExpression(node) {
        check(node, effectMethod(sourceCode, node));
      },
      ImportSpecifier(node) {
        if (
          node.parent.type !== "ImportDeclaration" ||
          node.parent.source.value !== "effect/Effect" ||
          node.parent.importKind === "type" ||
          node.importKind === "type"
        )
          return;

        const method =
          node.imported.type === "Identifier"
            ? node.imported.name
            : node.imported.value;

        check(node, method);

        if (!entry() || !Text.startsWith(method, "run")) return;

        // A runner can be passed directly to pipe without a call expression.
        for (const variable of sourceCode.getDeclaredVariables(node)) {
          for (const reference of variable.references)
            if (reference.isRead()) check(reference.identifier, method);
        }
      },
      VariableDeclarator(node) {
        if (
          node.id.type !== "ObjectPattern" ||
          node.init?.type !== "Identifier"
        )
          return;

        const binding = resolveVariable(sourceCode, node.init)?.defs[0];

        if (
          binding?.type !== "ImportBinding" ||
          binding.parent?.type !== "ImportDeclaration"
        )
          return;

        const { source } = binding.parent;
        const specifier = binding.node;

        const namespace =
          source.value === "effect/Effect" &&
          specifier.type === "ImportNamespaceSpecifier";

        const named =
          source.value === "effect" &&
          specifier.type === "ImportSpecifier" &&
          specifier.imported.type === "Identifier" &&
          specifier.imported.name === "Effect";

        if (!namespace && !named) return;

        for (const prop of node.id.properties) {
          if (prop.type === "Property" && prop.key.type === "Identifier")
            check(prop, prop.key.name);
        }
      },
    };
  },
});

function oauthException(
  sourceCode: SourceCode,
  value: ESTree.Expression,
  adapter: string,
) {
  if (value.type !== "NewExpression" || value.callee.type !== "Identifier")
    return false;

  const binding = resolveVariable(sourceCode, value.callee)?.defs[0];

  return (
    binding?.type === "ImportBinding" &&
    binding.parent?.type === "ImportDeclaration" &&
    binding.parent.source.value === "@atproto/oauth-provider/errors" &&
    binding.node.type === "ImportSpecifier" &&
    binding.node.imported.type === "Identifier" &&
    Arr.contains(
      adapter === "oauth-provider"
        ? ["OAuthError"]
        : [
            "InvalidGrantError",
            "InvalidRequestError",
            "InvalidCredentialsError",
          ],
      binding.node.imported.name,
    )
  );
}

function errorMapper(
  source: SourceCode,
  fn: ESTree.ArrowFunctionExpression | ESTree.Function,
) {
  const owner = fn.parent;

  if (owner.type === "CallExpression")
    return (
      owner.arguments.at(-1) === fn &&
      mappers.has(effectMethod(source, owner.callee) ?? "")
    );

  if (
    owner.type !== "Property" ||
    owner.value !== fn ||
    owner.parent.type !== "ObjectExpression"
  )
    return false;

  const key = owner.key;
  const mapper = isStringLiteral(key) ? key.value : undefined;

  if (
    (key.type === "Identifier" && !owner.computed ? key.name : mapper) !==
    "catch"
  )
    return false;

  let options: ESTree.Expression = owner.parent;

  while (
    options.parent.type === "TSSatisfiesExpression" ||
    options.parent.type === "TSAsExpression" ||
    options.parent.type === "TSNonNullExpression"
  )
    options = options.parent;

  const call = options.parent;

  if (call.type !== "CallExpression" || call.arguments[0] !== options)
    return false;

  const method = effectMethod(source, call.callee);

  return method === "try" || method === "tryPromise";
}

const typedFailure = defineRule({
  meta: {
    type: "problem",
    schema: [
      { type: "string", enum: ["oauth-store", "oauth-provider", "definition"] },
    ],
    messages: {
      failure:
        "Model the failure with a typed reason and preserve the original cause.",
    },
  },
  create(context) {
    return {
      ThrowStatement(node) {
        const value = node.argument;

        if (
          context.options[0] === "definition" &&
          value.type === "NewExpression" &&
          value.callee.type === "Identifier" &&
          value.callee.name === "TypeError" &&
          !nested(context.sourceCode, node)
        )
          return;

        if (
          (context.options[0] === "oauth-store" ||
            context.options[0] === "oauth-provider") &&
          oauthException(
            context.sourceCode,
            node.argument,
            context.options[0],
          ) &&
          !nested(context.sourceCode, node)
        )
          return;

        context.report({ node, messageId: "failure" });
      },
      CallExpression(node) {
        const value = node.arguments.at(0);

        if (
          (isStringLiteral(value) || value?.type === "TemplateLiteral") &&
          effectMethod(context.sourceCode, node.callee) === "fail"
        )
          context.report({ node: value, messageId: "failure" });
      },
      ArrowFunctionExpression(node) {
        if (
          (isStringLiteral(node.body) ||
            node.body.type === "TemplateLiteral") &&
          errorMapper(context.sourceCode, node)
        )
          context.report({ node: node.body, messageId: "failure" });
      },
      ReturnStatement(node) {
        const value = node.argument;

        if (!isStringLiteral(value) && value?.type !== "TemplateLiteral")
          return;

        for (let fn: ESTree.Node | null = node.parent; fn; fn = fn.parent) {
          if (fn.type === "FunctionDeclaration") return;

          if (
            fn.type !== "FunctionExpression" &&
            fn.type !== "ArrowFunctionExpression"
          )
            continue;

          if (errorMapper(context.sourceCode, fn))
            context.report({ node: value, messageId: "failure" });

          return;
        }
      },
    };
  },
});

export default eslintCompatPlugin({
  meta: { name: "boundary" },
  rules: { interop, "typed-failure": typedFailure },
});
