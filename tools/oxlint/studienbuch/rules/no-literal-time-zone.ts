import { defineRule } from "vite-plus/lint/plugins";

import { memberKey, propertyKey, staticString, unwrap } from "../syntax.ts";
import { sources, tests, withFixtures, type Scope } from "../scope.ts";

// "Today" at a school comes from its row through `School.today`. Core holds the default zone, which
// the demo and dev schools use too.
export const scope: Scope = {
  files: sources,
  excludeFiles: [...withFixtures("packages/core/**"), ...tests],
};

const CONSTRUCTORS = new Set(["make", "makeOption", "makeEffect"]);

/**
 * "Today" comes from the school's row through core's `School.today`, so the device and the server
 * agree on it. Only core, which holds `School.defaultTimeZone`, and tests write a time zone out,
 * whether as a `TimeZone` or as the `timeZone` option of a formatter such as `Intl.DateTimeFormat`.
 */
export const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow `TimeZone.make` or a `timeZone` option with a literal zone outside core and tests.",
    },
    messages: {
      literalTimeZone:
        "`{{zone}}` decides the date for every school. Read the school's row and call `School.today(school, now)` from @stu/core, which falls back to `School.defaultTimeZone` where no row arrived yet. A school without a source of its own takes `School.defaultTimeZone` too.",
      literalTimeZoneOption:
        "`{{zone}}` formats this time in a zone of its own. Turn the instant into the school's date and time with `School.now(school, at)` and write it with `DateText` from @stu/core, or pass `School.defaultTimeZone`.",
    },
  },
  create(context) {
    return {
      Property(node) {
        const zone = propertyKey(node) === "timeZone" ? staticString(unwrap(node.value)) : null;

        if (zone !== null) {
          context.report({ node, messageId: "literalTimeZoneOption", data: { zone } });
        }
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);

        if (callee.type !== "MemberExpression") return;

        if (!CONSTRUCTORS.has(memberKey(callee) ?? "")) return;

        const schema = unwrap(callee.object);

        const name =
          schema.type === "Identifier"
            ? schema.name
            : schema.type === "MemberExpression"
              ? memberKey(schema)
              : null;

        const [first] = node.arguments;
        const zone = first === undefined ? null : staticString(first);

        if (name === "TimeZone" && zone !== null) {
          context.report({ node, messageId: "literalTimeZone", data: { zone } });
        }
      },
    };
  },
});
