import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { withFixtures, type Scope } from "../scope.ts";

export const scope: Scope = {
  files: withFixtures("apps/app/src/**", "packages/ui/src/**", "packages/domain-ui/src/**"),
};

/** The element whose own props hold `node`, null when none does. */
function propsOwner(node: ESTree.Node): ESTree.JSXOpeningElement | null {
  let current = node.parent;

  while (current !== null && current.type !== "JSXOpeningElement") current = current.parent;

  return current;
}

/** A focus ring drawn as a text field's shadow makes its text jump to the edge on Android. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow `boxShadow` in the style of a `TextInput`.",
    },
    messages: {
      shadow:
        "Put the shadow on a View around the input, as `Field` does. On Android each new shadow gives the text field a new background, and its padding falls back to the system's.",
    },
  },
  create(context) {
    return {
      Property(node) {
        if (node.key.type !== "Identifier" || node.key.name !== "boxShadow") return;

        const owner = propsOwner(node);

        if (owner?.name.type === "JSXIdentifier" && owner.name.name === "TextInput") {
          context.report({ node, messageId: "shadow" });
        }
      },
    };
  },
});
