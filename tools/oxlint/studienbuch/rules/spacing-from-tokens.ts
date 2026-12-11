import { defineRule, type Context, type ESTree } from "vite-plus/lint/plugins";

import { resolve } from "../bindings.ts";
import { reactCode, type Scope } from "../scope.ts";
import { isNumberLiteral, propertyKey, unwrap } from "../syntax.ts";

export const scope: Scope = { files: reactCode };

const SPACING =
  /^(?:(?:margin|padding)(?:Top|Bottom|Left|Right|Horizontal|Vertical|Start|End|Block|BlockStart|BlockEnd|Inline|InlineStart|InlineEnd)?|gap|rowGap|columnGap)$/u;

// A point or less is an optical nudge, such as a glyph set onto a text's baseline, not spacing.
const NUDGE = 1;

/** The value of `12`, `-12` or `+12`, null for anything else. */
function signedNumber(node: ESTree.Node): number | null {
  const value = unwrap(node);

  if (isNumberLiteral(value)) return value.value;

  if (value.type !== "UnaryExpression" || (value.operator !== "-" && value.operator !== "+")) {
    return null;
  }

  const inner = signedNumber(value.argument);

  return inner === null || value.operator === "+" ? inner : -inner;
}

/** The number a `const` in this module holds, or null. */
function constNumber(context: Context, node: Extract<ESTree.Node, { type: "Identifier" }>) {
  const definition = resolve(context, node, node.name)?.defs[0];

  if (
    definition?.type !== "Variable" ||
    definition.parent?.type !== "VariableDeclaration" ||
    definition.parent.kind !== "const" ||
    definition.node.type !== "VariableDeclarator" ||
    definition.node.init === null
  ) {
    return null;
  }

  return signedNumber(definition.node.init);
}

const ARITHMETIC = new Set(["+", "-", "*", "/", "%"]);

/**
 * The numbers in `node` that stand in for a token or nudge one: the value itself, a `const` that is
 * the whole value, a branch of a conditional, or a side of `+` or `-`. A number that multiplies or
 * divides scales the other side, a named size inside arithmetic, such as a marker's width, derives
 * the value, and a condition, such as the left of `&&`, decides nothing about the size: all pass.
 */
function offsets(context: Context, node: ESTree.Node, whole: boolean): ReadonlyArray<number> {
  const value = unwrap(node);

  const number =
    signedNumber(value) ??
    (whole && value.type === "Identifier" ? constNumber(context, value) : null);

  if (number !== null) return Math.abs(number) <= NUDGE ? [] : [number];

  if (value.type === "UnaryExpression") return offsets(context, value.argument, whole);

  if (value.type === "ConditionalExpression") {
    return [
      ...offsets(context, value.consequent, whole),
      ...offsets(context, value.alternate, whole),
    ];
  }

  if (value.type === "LogicalExpression") {
    const sides = value.operator === "&&" ? [value.right] : [value.left, value.right];

    return sides.flatMap((side) => offsets(context, side, whole));
  }

  if (value.type !== "BinaryExpression" || !ARITHMETIC.has(value.operator)) return [];

  const sides = [value.left, value.right];

  if (value.operator === "+" || value.operator === "-") {
    return sides.flatMap((side) => offsets(context, side, false));
  }

  return sides.flatMap((side) =>
    signedNumber(side) === null ? offsets(context, side, false) : [],
  );
}

/** Spacing off the scale is how screens drift apart, one nudged padding at a time. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require margins, paddings and gaps to come from the spacing tokens.",
    },
    messages: {
      raw: "`{{key}}` uses the number {{value}}. Take spacing from `Tokens.space` or `Tokens.layout`, or derive it from them, so every screen keeps the same scale.",
    },
  },
  create(context) {
    return {
      Property(node) {
        const key = propertyKey(node);

        if (key === null || !SPACING.test(key)) return;

        for (const value of offsets(context, node.value, true)) {
          context.report({
            node: node.value,
            messageId: "raw",
            data: { key, value: String(value) },
          });
        }
      },
    };
  },
});
