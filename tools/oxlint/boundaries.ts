import {
  defineRule,
  eslintCompatPlugin,
  type ESTree,
  type SourceCode,
} from "@oxlint/plugins";
import { Array as Arr } from "effect";
import { effectMethod } from "./anti-slop/effect/shared/effect-method.ts";
import { isStringLiteral } from "./anti-slop/effect/shared/tagged-values.ts";
import { resolveVariable } from "./anti-slop/shared/scope.ts";
import { interopRule, nested } from "./anti-slop/effect/shared/interop.ts";

const interop = interopRule("boundary");

const mappers = new Set([
  "failSync",
  "mapError",
  "catch",
  "catchTag",
  "catchIf",
]);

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

        for (const fn of Arr.reverse(context.sourceCode.getAncestors(node))) {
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
  rules: {
    interop,
    "fixture-provider": interopRule("providers"),
    "typed-failure": typedFailure,
  },
});
