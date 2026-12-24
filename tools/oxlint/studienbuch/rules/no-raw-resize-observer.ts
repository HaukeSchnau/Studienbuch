import { defineRule } from "vite-plus/lint/plugins";

import { pathOf } from "../syntax.ts";
import { clientCode, type Scope } from "../scope.ts";

// useHeight.web.ts is the one exception: React Native for the web reports `onLayout` a task after
// the paint, and its observer with `flushSync` is how a size lands in the frame it changed in.
export const scope: Scope = {
  files: clientCode,
  excludeFiles: ["packages/ui/src/useHeight.web.ts"],
};

// Ported from T3 Code's rule of the same name (github.com/pingdotgg/t3code, MIT, copyright T3 Tools
// Inc.). T3 points at its own `observeResize`; React Native's `onLayout` does that job here.

const CONSTRUCTORS = new Set(
  ["", "globalThis.", "window.", "self."].map((prefix) => `${prefix}ResizeObserver`),
);

/** Client code measures with `onLayout`, which works on all three platforms. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow constructing ResizeObserver directly in client code; use `onLayout`.",
    },
    messages: {
      resizeObserver:
        "Measure with `onLayout`, which React Native implements on iOS, Android and the web, or with `useHeight` in packages/ui when a size must not lag its view by a frame on the web. React Native 0.88 ships ResizeObserver only behind a feature flag that is off.",
    },
  },
  create(context) {
    return {
      NewExpression(node) {
        if (CONSTRUCTORS.has(pathOf(node.callee) ?? "")) {
          context.report({ node: node.callee, messageId: "resizeObserver" });
        }
      },
    };
  },
});
