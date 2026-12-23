import {
  defineRule,
  eslintCompatPlugin,
  type ESTree,
  type SourceCode,
} from "@oxlint/plugins";
import { Array as Arr } from "effect";
import {
  failureValues,
  stringFailure,
} from "./anti-slop/effect/shared/failures.ts";
import { resolveVariable } from "./anti-slop/shared/scope.ts";
import {
  interopRule,
  nested,
  owner as operationOwner,
} from "./anti-slop/effect/shared/interop.ts";

const interop = interopRule("boundary");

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

const typedFailure = defineRule({
  meta: {
    type: "problem",
    schema: [
      { type: "string", enum: ["oauth-store", "oauth-provider", "definition"] },
      { type: "array", items: { type: "string" }, uniqueItems: true },
    ],
    messages: {
      failure:
        "Model the failure with a typed reason and preserve the original cause.",
      exception:
        "Throw only the contracted error at the adapter. Unapproved operation: {{operation}}",
    },
  },
  create(context) {
    const [adapter, operations] = context.options;
    const remaining = new Set(Arr.isArray(operations) ? operations : []);

    return {
      ThrowStatement(node) {
        const value = node.argument;

        if (
          value.type !== "NewExpression" ||
          value.callee.type !== "Identifier" ||
          nested(context.sourceCode, node)
        ) {
          context.report({ node, messageId: "failure" });

          return;
        }

        const operation =
          operationOwner(node) +
          ": " +
          value.callee.name +
          "(" +
          Arr.join(
            Arr.map(value.arguments, (arg) => context.sourceCode.getText(arg)),
            ", ",
          ) +
          ")";

        const allowed =
          adapter === "definition"
            ? value.callee.name === "TypeError" &&
              !resolveVariable(context.sourceCode, value.callee)?.defs.length
            : (adapter === "oauth-store" || adapter === "oauth-provider") &&
              oauthException(context.sourceCode, value, adapter);

        if (!allowed || !remaining.delete(operation))
          context.report({ node, messageId: "exception", data: { operation } });
      },
      CallExpression(node) {
        const source = context.sourceCode;

        for (const { value, parameters } of failureValues(source, node)) {
          if (stringFailure(source, value, parameters))
            context.report({ node: value, messageId: "failure" });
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
