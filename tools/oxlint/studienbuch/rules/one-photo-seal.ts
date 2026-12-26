import { defineRule } from "vite-plus/lint/plugins";

import { importOf } from "../bindings.ts";
import { tests, withFixtures, type Scope } from "../scope.ts";
import { memberKey, unwrap } from "../syntax.ts";

// `Photos.seal` strips a photo first. The privacy notice says that where it was taken never leaves
// the device, so nothing in the app may seal one past it.
export const scope: Scope = {
  files: withFixtures("apps/app/src/**"),
  excludeFiles: ["apps/app/src/infra/photos/Photos.ts", ...tests],
};

/** A photo is sealed through `Photos.seal`, which drops its metadata. */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow `SealedBlob.seal` in the app outside infra/photos/Photos.ts.",
    },
    messages: {
      seal: "Seal a photo with `Photos.seal` from infra/photos/Photos.ts. It drops where, when and with what the photo was taken, which the privacy notice promises.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const object = unwrap(node.object);

        if (object.type !== "Identifier" || memberKey(node) !== "seal") return;
        const binding = importOf(context, object);

        if (binding?.name === "SealedBlob" && binding.module.startsWith("@stu/e2ee")) {
          context.report({ node, messageId: "seal" });
        }
      },
    };
  },
});
