import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { importOf, isGlobalRead } from "../bindings.ts";
import { memberKey, moduleExportName, propertyKey, unwrap } from "../syntax.ts";
import { withFixtures, type Scope } from "../scope.ts";

// ui/Links.ts is the one place that opens an address outside the app.
export const scope: Scope = {
  files: withFixtures("apps/app/src/**"),
  excludeFiles: ["apps/app/src/ui/Links.ts"],
};

const LINKING_MODULES = new Set(["react-native", "expo-linking"]);
const WINDOWS = new Set(["window", "globalThis", "self"]);

/** A way out of the app goes through `Links.press`, which works the same way on all three platforms. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow opening a URL with `Linking.openURL` or `window.open` outside ui/Links.ts; use `Links.press`.",
    },
    messages: {
      openUrl:
        "Leave the app through `Links.press` from ui/Links.ts. On the web it makes an anchor, which opens a page in a new tab and a mail in the mail app, and the student can copy its address; react-native-web's `Linking.openURL` and `window.open` open a popup instead. On the phones it calls `Linking.openURL`.",
    },
  },
  create(context) {
    /** `Linking` from react-native or expo-linking, `RN.Linking`, or expo-linking's namespace. */
    const isLinking = (node: ESTree.Node) => {
      const expression = unwrap(node);

      if (expression.type === "Identifier") {
        const binding = importOf(context, expression);

        return (
          binding !== null &&
          LINKING_MODULES.has(binding.module) &&
          (binding.name === "Linking" ||
            (binding.module === "expo-linking" && binding.name === "*"))
        );
      }

      if (expression.type !== "MemberExpression" || memberKey(expression) !== "Linking") {
        return false;
      }

      const object = unwrap(expression.object);
      const binding = object.type === "Identifier" ? importOf(context, object) : null;

      return binding !== null && LINKING_MODULES.has(binding.module) && binding.name === "*";
    };

    /** The browser's own `window`, also as `globalThis.window`, not a local of that name. */
    const isWindow = (node: ESTree.Node): boolean => {
      const expression = unwrap(node);

      if (expression.type === "MemberExpression") {
        return WINDOWS.has(memberKey(expression) ?? "") && isWindow(expression.object);
      }

      return (
        expression.type === "Identifier" &&
        WINDOWS.has(expression.name) &&
        isGlobalRead(context, expression)
      );
    };

    /** `openURL` of a Linking or `open` of the window, the way out this rule closes. */
    const opensUrl = (key: string | null, object: ESTree.Node) =>
      (key === "openURL" && isLinking(object)) || (key === "open" && isWindow(object));

    return {
      ImportDeclaration(node) {
        if (node.source.value !== "expo-linking" || node.importKind === "type") return;

        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.importKind !== "type" &&
            moduleExportName(specifier.imported) === "openURL"
          ) {
            context.report({ node: specifier, messageId: "openUrl" });
          }
        }
      },
      MemberExpression(node) {
        if (opensUrl(memberKey(node), node.object)) {
          context.report({ node, messageId: "openUrl" });
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || node.init === null) return;

        // `const { open } = window` takes the same way out.
        for (const property of node.id.properties) {
          if (property.type === "Property" && opensUrl(propertyKey(property), node.init)) {
            context.report({ node: property, messageId: "openUrl" });
          }
        }
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);

        if (
          callee.type === "Identifier" &&
          callee.name === "open" &&
          isGlobalRead(context, callee)
        ) {
          context.report({ node, messageId: "openUrl" });
        }
      },
    };
  },
});
