import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { isFunction, pathOf } from "../syntax.ts";

// `SyncQuery.family` is an `Atom.family` too.
const FAMILIES = new Set(["Atom.family", "SyncQuery.family"]);

/** Whether `node` sits in the callback of another `Atom.family`. */
function inFamily(node: ESTree.Node): boolean {
  for (let current = node.parent; current !== null; current = current.parent) {
    const call = current.parent;

    if (
      isFunction(current) &&
      call?.type === "CallExpression" &&
      pathOf(call.callee) === "Atom.family" &&
      call.arguments[0] === current
    ) {
      return true;
    }
  }

  return false;
}

/**
 * No `Atom.family` inside another. A family holds its members by `WeakRef` where the engine has one,
 * and nothing else holds an inner family: after a garbage collection the next call builds a new one,
 * whose atoms start over as `Initial` while the old ones are still mounted.
 */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow an `Atom.family` inside another `Atom.family`." },
    messages: {
      nested:
        "A family inside a family is rebuilt after a garbage collection, and its atoms start over. Key one family by both, such as `Atom.family(({ accountId, key }: { readonly accountId: string; readonly key: string }) => …)`: Effect compares plain objects by their fields.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        // A family called at once hands out one atom, which the outer family holds.
        const kept = node.parent.type === "CallExpression" && node.parent.callee === node;

        if (FAMILIES.has(pathOf(node.callee) ?? "") && !kept && inFamily(node)) {
          context.report({ node, messageId: "nested" });
        }
      },
    };
  },
});
