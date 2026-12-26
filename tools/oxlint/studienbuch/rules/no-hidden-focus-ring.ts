import { defineRule } from "vite-plus/lint/plugins";

import { withFixtures, type Scope } from "../scope.ts";

// The text fields draw the focus on their own edge instead of the ring (CodeField on its boxes,
// WritingField on its frame).
export const scope: Scope = {
  files: withFixtures("apps/app/src/**", "packages/ui/src/**", "packages/domain-ui/src/**"),
  excludeFiles: [
    "packages/ui/src/Field.tsx",
    "packages/ui/src/WritingField.tsx",
    "apps/app/src/features/account/CodeField.tsx",
  ],
};

/** Whatever takes the focus shows the browser's ring, a title that takes it by script included. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow styles that hide the browser's focus ring.",
    },
    messages: {
      hidden:
        "Leave the outline out. The browser draws its ring only for someone using the keyboard, who otherwise can't see where the focus is, and the accessibility statement (/barrierefreiheit) says it always shows.",
    },
  },
  create(context) {
    return {
      Property(node) {
        if (node.key.type !== "Identifier" || node.value.type !== "Literal") return;

        const hidden =
          (node.key.name === "outlineWidth" && node.value.value === 0) ||
          (node.key.name === "outlineStyle" && node.value.value === "none");

        if (hidden) context.report({ node, messageId: "hidden" });
      },
    };
  },
});
