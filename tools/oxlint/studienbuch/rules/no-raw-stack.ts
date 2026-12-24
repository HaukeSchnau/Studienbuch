import { defineRule } from "vite-plus/lint/plugins";

import { moduleExportName } from "../syntax.ts";
import { withFixtures, type Scope } from "../scope.ts";

// AppStack is the one place that wraps expo-router's Stack.
export const scope: Scope = {
  files: withFixtures("apps/app/src/**"),
  excludeFiles: ["apps/app/src/ui/navigation/AppStack.tsx", "**/*.browser.test.tsx"],
};

/** A layout's stack goes through `AppStack`, which drops the transitions with reduced motion. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require the app's layouts to use AppStack instead of expo-router's Stack.",
    },
    messages: {
      stack:
        "Use `AppStack` from ui/navigation/AppStack.tsx. expo-router's Stack slides pages and sheets in on the phones even when the student asked for less motion. `Stack.Screen` inside it is fine.",
    },
  },
  create(context) {
    // Local names bound to expo-router's `Stack`.
    const stacks = new Set<string>();

    return {
      ImportDeclaration(node) {
        if (node.source.value !== "expo-router") return;

        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            moduleExportName(specifier.imported) === "Stack"
          ) {
            stacks.add(specifier.local.name);
          }
        }
      },
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && stacks.has(node.name.name)) {
          context.report({ node, messageId: "stack" });
        }
      },
    };
  },
});
