import { type Context, defineRule, type ESTree } from "vite-plus/lint/plugins";

import { importOf } from "../bindings.ts";
import { memberKey, propertyKey, unwrap } from "../syntax.ts";
import { withFixtures, type Scope } from "../scope.ts";

// The window's width belongs to what lies over all of it or beside the pages: the frame itself, the
// tabs' rail, the sheets, and what flies between a page and a sheet.
export const scope: Scope = {
  files: withFixtures("apps/app/src/**", "packages/{ui,domain-ui}/src/**"),
  excludeFiles: [
    "packages/ui/src/Frame.ts",
    "apps/app/src/ui/navigation/{PageFrame.tsx,useArrangement.ts}",
    "apps/app/src/ui/SheetFrame.tsx",
    "**/*.test.{ts,tsx}",
  ],
};

/** Whether a call asks for the window's size, whatever the import is called here. */
const isWindow = (context: Context, { callee }: ESTree.CallExpression) => {
  const name = unwrap(callee);
  const member = name.type === "MemberExpression" ? name : undefined;
  const base = member === undefined ? name : unwrap(member.object);
  const key = member === undefined ? undefined : memberKey(member);

  if (base.type !== "Identifier") return false;

  const from = importOf(context, base);

  if (from?.module !== "react-native") return false;

  // `Dimensions` is read by its `get`, the hook is called itself.
  return from.name === "*"
    ? key === "useWindowDimensions"
    : from.name === "Dimensions"
      ? key === "get"
      : from.name === "useWindowDimensions";
};

/** Whether what is done with the size at once leaves its width alone. */
const leavesWidth = (node: ESTree.Node): boolean => {
  const parent = node.parent;

  if (parent?.type === "MemberExpression") {
    return parent.object === node && ![null, "width"].includes(memberKey(parent));
  }

  return (
    parent?.type === "VariableDeclarator" &&
    parent.id.type === "ObjectPattern" &&
    parent.id.properties.every(
      (property) =>
        property.type !== "RestElement" && ![null, "width"].includes(propertyKey(property)),
    )
  );
};

/** A page beside the rail or another page is narrower than the window, so it asks its frame. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow reading the window's width where a page's own frame counts." },
    messages: {
      windowWidth:
        "Take the width from `Frame.useFrame()` in packages/ui. A page beside the web's rail or another page is narrower than the window. `fontScale` and `height` may come from `useWindowDimensions`.",
    },
  },
  create(context) {
    return {
      // Only `fontScale`, `height` and the like may be taken from it at once. The whole size under a
      // name, handed on or returned would carry the width past this rule.
      CallExpression(node) {
        if (isWindow(context, node) && !leavesWidth(node)) {
          context.report({ node, messageId: "windowWidth" });
        }
      },
    };
  },
});
