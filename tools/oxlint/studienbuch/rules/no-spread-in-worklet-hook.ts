import { defineRule } from "vite-plus/lint/plugins";

import { pathOf, unwrap } from "../syntax.ts";

// `reanimatedObjectHooks` in react-native-worklets/plugin.
const HOOKS = new Set([
  "useAnimatedScrollHandler",
  "useFlingGesture",
  "useHoverGesture",
  "useLongPressGesture",
  "useManualGesture",
  "useNativeGesture",
  "usePanGesture",
  "usePinchGesture",
  "useRotationGesture",
  "useTapGesture",
]);

/**
 * No spread in the settings of a gesture or scroll handler. The worklets plugin, which only the phones'
 * bundle runs, refuses one, so no iOS or Android build can be made while the web and every test work.
 */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Disallow a spread in the object a worklet hook takes." },
    messages: {
      spread:
        "The phones' bundle can't be built with a spread in the settings of `{{hook}}`. Write the field out, such as `hitSlop: scrolls ? { top: 0 } : undefined`.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const hook = pathOf(node.callee);
        const settings = node.arguments[0];

        if (hook === null || !HOOKS.has(hook) || settings === undefined) return;

        const object = unwrap(settings);

        if (object.type !== "ObjectExpression") return;

        for (const property of object.properties) {
          if (property.type === "SpreadElement") {
            context.report({ node: property, messageId: "spread", data: { hook } });
          }
        }
      },
    };
  },
});
