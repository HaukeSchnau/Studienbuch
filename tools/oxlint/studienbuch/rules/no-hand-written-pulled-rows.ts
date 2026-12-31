import { defineRule } from "vite-plus/lint/plugins";

import { withFixtures, type Scope } from "../scope.ts";

export const scope: Scope = {
  files: withFixtures("apps/app/src/**"),
  excludeFiles: ["apps/app/src/infra/runtime/PulledTesting.ts"],
};

// The tables that only the sync engine writes on a device, quoted or not.
const TABLE = String.raw`(?:main\.)?["\[]?(?:sync_space|base_row|pending_row)\b["\]]?`;

// New rows, and an update that gives a row another identity.
const WRITES = [
  new RegExp(String.raw`\b(?:insert(?:\s+or\s+\w+)?|replace)\s+into\s+${TABLE}`, "iu"),
  new RegExp(
    String.raw`\bupdate\s+${TABLE}\s+set\s+(?:[^;]*,\s*)?"?(?:id|space|kind|tbl)"?\s*=`,
    "iu",
  ),
];

const writes = (text: string) => WRITES.some((each) => each.test(text));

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
        if (writes(node.value.raw)) context.report({ node, messageId: "byHand" });
      },
      Literal(node) {
        if (writes(String(node.value))) context.report({ node, messageId: "byHand" });
      },
    };
  },
});
