import { defineRule, eslintCompatPlugin, type ESTree } from "@oxlint/plugins";
import { Array as Arr, String as Text } from "effect";

const internalTag = /^[\t ]*\*?[\t ]*@internal(?=\s|$)/mu;

const requireInternalJsdoc = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require @internal JSDoc on exports from internal modules.",
    },
    messages: {
      missingTag: "Mark this internal export with JSDoc containing @internal.",
    },
  },
  create(context) {
    const { sourceCode } = context;

    function hasInternalTag(node: ESTree.Node) {
      const comment = sourceCode.getCommentsBefore(node).at(-1);
      const previousLine = sourceCode.getTokenBefore(node)?.loc.end.line ?? 0;

      return (
        comment?.type === "Block" &&
        Text.startsWith(comment.value, "*") &&
        comment.loc.start.line > previousLine &&
        internalTag.test(comment.value)
      );
    }

    function isAnnotatedBinding(
      reference: Extract<ESTree.Node, { type: "Identifier" }>,
    ) {
      const binding = sourceCode.getScope(reference).set.get(reference.name);

      if (!binding) return false;

      return Arr.some(binding.defs, ({ type, node, parent }) => {
        if (type === "ImportBinding") return true;
        const declaration = type === "Variable" ? (parent ?? node) : node;
        const owner = declaration.parent;

        return hasInternalTag(
          owner?.type === "ExportNamedDeclaration" ? owner : declaration,
        );
      });
    }

    function checkDefault(node: ESTree.Node, value: ESTree.Node) {
      if (hasInternalTag(node)) return;

      if (value.type === "Identifier" && isAnnotatedBinding(value)) return;

      context.report({ node, messageId: "missingTag" });
    }

    return {
      ExportNamedDeclaration(node) {
        if (node.source || hasInternalTag(node)) return;

        if (node.declaration) {
          context.report({ node, messageId: "missingTag" });

          return;
        }

        for (const specifier of node.specifiers) {
          if (
            specifier.local.type === "Identifier" &&
            isAnnotatedBinding(specifier.local)
          )
            continue;

          context.report({ node: specifier, messageId: "missingTag" });
        }
      },
      ExportDefaultDeclaration: (node) => checkDefault(node, node.declaration),
      TSExportAssignment: (node) => checkDefault(node, node.expression),
    };
  },
});

export default eslintCompatPlugin({
  meta: { name: "workspace" },
  rules: { "require-internal-jsdoc": requireInternalJsdoc },
});
