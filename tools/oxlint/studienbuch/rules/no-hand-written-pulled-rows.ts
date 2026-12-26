import { defineRule } from "vite-plus/lint/plugins";

import { withFixtures, type Scope } from "../scope.ts";

export const scope: Scope = {
  files: withFixtures("apps/app/src/**"),
  excludeFiles: ["apps/app/src/infra/runtime/PulledTesting.ts"],
};

// The tables that only the sync engine writes on a device.
const WRITE = /\binsert\s+(?:or\s+\w+\s+)?into\s+(?:sync_space|base_row|pending_row)\b/iu;

/** A test's pulled rows pass `PulledTesting`, which refuses what no server could have sent. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow writing the device's spaces and rows by hand; `PulledTesting` checks their ids.",
    },
    messages: {
      byHand:
        "Write a device's spaces and rows with `PulledTesting`. It refuses ids that no server makes, such as a course's space under the course's own id, which once hid a fault from every test.",
    },
  },
  create(context) {
    return {
      TemplateElement(node) {
        if (WRITE.test(node.value.raw)) context.report({ node, messageId: "byHand" });
      },
    };
  },
});
