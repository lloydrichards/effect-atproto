import type { ESTree, SourceCode } from "@oxlint/plugins";
import { resolveIdentifier, unwrapExpression } from "./effect-modules.ts";
import { memberWritten, reboundBetween, resolveConst, wrapped } from "./static-values.ts";

function fixedTuple(type: ESTree.TSType | undefined): boolean {
	if (type?.type === "TSTypeOperator" && type.operator === "readonly") return fixedTuple(type.typeAnnotation);
	return type?.type === "TSTupleType" && type.elementTypes.every(item =>
		item.type !== "TSRestType" && !(item.type === "TSNamedTupleMember" && item.elementType.type === "TSRestType"));
}

function cappedSlice(source: SourceCode, node: ESTree.CallExpression): boolean {
	const callee = node.callee;
	if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "slice") return false;
	const [start, end] = node.arguments;
	if (start?.type !== "Literal" || start.value !== 0 || !end || end.type === "SpreadElement") return false;
	const limit = resolveConst(source, end);
	return limit.type === "Literal" && typeof limit.value === "number" &&
		Number.isSafeInteger(limit.value) && limit.value >= 0;
}

function mapReceiver(node: ESTree.Expression) {
	if (node.type !== "CallExpression") return;
	const callee = node.callee;
	if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "map" ||
		callee.object.type === "Super") return;
	return unwrapExpression(callee.object);
}

/** Match the collection's own length or the length of a mapped source. */
export function usesLengthOf(source: SourceCode, input: ESTree.Expression, owner: ESTree.Expression): boolean {
	const target = resolveConst(source, owner);
	let current = resolveConst(source, input);
	for (let depth = 0; depth < 16; depth++) {
		if (current === target) return true;
		if (current.type === "Identifier" && target.type === "Identifier" && current.name === target.name) {
			const binding = resolveIdentifier(source, current);
			if (binding !== resolveIdentifier(source, target)) return false;
			const start = Math.min(current.range[0], target.range[0]);
			const end = Math.max(current.range[0], target.range[0]);
			return !reboundBetween(source, current, start, end);
		}
		const receiver = mapReceiver(current);
		if (!receiver) return false;
		current = resolveConst(source, receiver);
	}
	return false;
}

// A later write can precede the next iteration or an invocation of a
// closure. Locals created inside the loop or closure start fresh each time.
function growthBefore(source: SourceCode, id: ESTree.Node, read: ESTree.Node) {
	const args: Array<ESTree.Argument> = [];
	let end = read.range[0];
	for (let node = read.parent; node; node = node.parent) {
		// A classic for-loop initializer runs once, unlike a for-of binding.
		if (node.type !== "ForStatement" && node.range[0] <= id.range[0] && id.range[1] <= node.range[1]) break;
		switch (node.type) {
			case "FunctionExpression": case "ArrowFunctionExpression": {
				const fn = wrapped(node);
				if (!node.async && !node.generator && fn.parent?.type === "CallExpression" && fn.parent.callee === fn) {
					// The call arguments follow the body in source but run first.
					args.push(...fn.parent.arguments);
					break;
				}
				return source.ast.range[1];
			}
			case "FunctionDeclaration": return source.ast.range[1];
			case "ForStatement": case "ForOfStatement": case "ForInStatement":
			case "WhileStatement": case "DoWhileStatement":
				end = node.range[1];
		}
	}
	if (!args.length) return end;
	return (offset: number) => offset < end || args.some(arg => arg.range[0] <= offset && offset < arg.range[1]);
}

/** Reject a formerly fixed input when a visible write could have grown it. */
export function fixedCollection(source: SourceCode, input: ESTree.Argument | undefined, depth = 0): boolean {
	if (!input || input.type === "SpreadElement" || depth >= 16) return false;
	const raw = unwrapExpression(input);
	if (raw.type === "Identifier") {
		const binding = resolveIdentifier(source, raw)?.identifiers[0];
		if (binding && fixedTuple(binding.typeAnnotation?.typeAnnotation))
			return !memberWritten(source, binding, growthBefore(source, binding, raw), "size");
	}

	const value = resolveConst(source, raw);
	const owner = wrapped(value).parent;
	if (owner?.type === "VariableDeclarator" && owner.id.type === "Identifier" &&
		memberWritten(source, owner.id, growthBefore(source, owner.id, raw), "size")) return false;

	switch (value.type) {
		case "ArrayExpression": return value.elements.every(element => element?.type !== "SpreadElement");
		case "ObjectExpression": return value.properties.every(property => property.type !== "SpreadElement");
		case "CallExpression": {
			const receiver = mapReceiver(value);
			// A map copies the current size. Later growth of its source is irrelevant.
			return receiver ? fixedCollection(source, receiver, depth + 1) : cappedSlice(source, value);
		}
		default: return false;
	}
}
