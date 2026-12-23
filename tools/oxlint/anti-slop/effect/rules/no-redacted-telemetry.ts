import { defineRule, type ESTree, type SourceCode } from "@oxlint/plugins";
import { effectMethod, isEffectPipe } from "../shared/effect-method.ts";
import { selection, resolveValue } from "../shared/static-fields.ts";
import {
  pipeReceiver,
  resolveIdentifier,
  isFunction,
} from "../shared/effect-modules.ts";
import { resolveConst } from "../shared/static-values.ts";

const telemetry = new Set([
  "log",
  "logInfo",
  "logDebug",
  "logTrace",
  "logError",
  "logFatal",
  "logWarning",
  "annotateLogs",
  "annotateLogsScoped",
  "withLogSpan",
  "annotateCurrentSpan",
  "annotateSpans",
  "linkSpans",
  "useSpan",
  "makeSpan",
  "makeSpanScoped",
  "withSpan",
  "withSpanScoped",
  "fn",
]);

function spanWrite(source: SourceCode, fn: ESTree.Expression) {
  const field = selection(source, fn);
  if (!field || (field.key !== "attribute" && field.key !== "event"))
    return false;
  const span = resolveConst(source, field.object);
  if (span.type === "YieldExpression" && span.delegate && span.argument) {
    const effect = resolveConst(source, span.argument);
    if (effect.type !== "CallExpression")
      return effectMethod(source, effect) === "currentSpan";
    const factory = effectMethod(source, effect.callee);
    return factory === "makeSpan" || factory === "makeSpanScoped";
  }
  if (span.type !== "Identifier") return false;
  const def = resolveIdentifier(source, span)?.defs[0];
  if (
    def?.type !== "Parameter" ||
    !isFunction(def.node) ||
    def.node.params[0] !== def.name
  )
    return false;
  const parent = def.node.parent;
  return (
    parent?.type === "CallExpression" &&
    effectMethod(source, resolveConst(source, parent.callee)) === "useSpan"
  );
}

function isTelemetry(source: SourceCode, expression: ESTree.Expression) {
  const fn = resolveConst(source, expression);
  if (fn.type === "CallExpression") {
    return (
      effectMethod(source, resolveConst(source, fn.callee)) === "logWithLevel"
    );
  }
  return telemetry.has(effectMethod(source, fn) ?? "") || spanWrite(source, fn);
}

// Follow values copied into the event. A check, a length or a callback containing
// an adapter call does not by itself put the underlying value into the event.
function exposed(source: SourceCode, argument: ESTree.Argument): boolean {
  const seen = new Set<ESTree.Node>();
  const inspect = (item: ESTree.Argument | null): boolean => {
    if (!item) return false;
    const node = resolveValue(
      source,
      item.type === "SpreadElement" ? item.argument : item,
    );
    if (seen.has(node)) return false;
    seen.add(node);
    switch (node.type) {
      case "CallExpression": {
        const callee = resolveConst(source, node.callee);
        if (effectMethod(source, callee, "Redacted") === "value") return true;
        const last = node.arguments.at(-1);
        return (
          (pipeReceiver(node) !== null || isEffectPipe(source, callee)) &&
          !!last &&
          last.type !== "SpreadElement" &&
          effectMethod(source, resolveConst(source, last), "Redacted") ===
            "value"
        );
      }
      case "ArrayExpression":
        return node.elements.some(inspect);
      case "ObjectExpression":
        return node.properties.some((p) =>
          p.type === "SpreadElement"
            ? inspect(p)
            : (p.computed &&
                p.key.type !== "PrivateIdentifier" &&
                inspect(p.key)) ||
              inspect(p.value),
        );
      case "TemplateLiteral":
        return node.expressions.some(inspect);
      case "ConditionalExpression":
        return inspect(node.consequent) || inspect(node.alternate);
      case "LogicalExpression":
        return inspect(node.left) || inspect(node.right);
      case "BinaryExpression":
        return (
          node.operator === "+" && (inspect(node.left) || inspect(node.right))
        );
      default:
        return false;
    }
  };
  return inspect(argument);
}

export const noRedactedTelemetry = defineRule({
  meta: {
    type: "problem",
    messages: {
      leak: "Redacted.value exposes a secret in telemetry. Omit the value or log a non-sensitive status.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const source = context.sourceCode;
        const receiver = pipeReceiver(node);
        if (
          receiver ||
          isEffectPipe(source, resolveConst(source, node.callee))
        ) {
          const [input, ...steps] = receiver
            ? [receiver, ...node.arguments]
            : node.arguments;
          let secret = !!input && exposed(source, input);
          for (const step of steps) {
            if (!step || step.type === "SpreadElement") break;
            if (secret && isTelemetry(source, step))
              context.report({ node: step, messageId: "leak" });
            secret =
              effectMethod(source, resolveConst(source, step), "Redacted") ===
              "value";
          }
          return;
        }
        if (!isTelemetry(source, node.callee)) return;
        for (const arg of node.arguments) {
          if (exposed(source, arg))
            context.report({ node: arg, messageId: "leak" });
        }
      },
    };
  },
});
