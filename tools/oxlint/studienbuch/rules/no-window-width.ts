import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { memberKey, pathOf, propertyKey, unwrap } from "../syntax.ts";
import { withFixtures, type Scope } from "../scope.ts";

// The window's width belongs to what lies over all of it or beside the pages: the frame itself, the
// tabs' rail, the sheets, and what flies between a page and a sheet.
export const scope: Scope = {
  files: withFixtures("apps/app/src/**", "packages/{ui,domain-ui}/src/**"),
  excludeFiles: [
    "packages/ui/src/Frame.ts",
    "apps/app/src/ui/navigation/{PageFrame.tsx,useArrangement.ts}",
    "apps/app/src/ui/SheetFrame.tsx",
    "apps/app/src/ui/useHeadedMotion.ts",
    "apps/app/src/features/timetable/LessonFlight.ts",
    "**/*.test.{ts,tsx}",
  ],
};

const isWindow = (node: ESTree.Node) => {
  const call = unwrap(node);

  return (
    call.type === "CallExpression" &&
    ["useWindowDimensions", "Dimensions.get"].includes(pathOf(call.callee) ?? "")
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
      MemberExpression(node) {
        if (memberKey(node) === "width" && isWindow(node.object)) {
          context.report({ node, messageId: "windowWidth" });
        }
      },
      VariableDeclarator(node) {
        if (node.init === null || !isWindow(node.init)) return;

        // A name for the whole window would carry its width past this rule.
        if (node.id.type !== "ObjectPattern") {
          context.report({ node: node.id, messageId: "windowWidth" });

          return;
        }

        for (const property of node.id.properties) {
          if (property.type === "RestElement" || propertyKey(property) === "width") {
            context.report({ node: property, messageId: "windowWidth" });
          }
        }
      },
    };
  },
});
