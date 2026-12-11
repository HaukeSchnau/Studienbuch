import { Text } from "@stu/ui/Text";

import { Licenses } from "./Licenses.ts";
import texts from "./LicenseTexts.json";

/** A package's licence texts, which the screen loads only when it opens one. */
export function LicenseText({ each }: { readonly each: Licenses.Package }) {
  return (
    <Text variant="footnote" weight="regular" selectable>
      {each.texts
        .flatMap((index) => texts[index] ?? [])
        .map(Licenses.reflow)
        .join("\n\n")}
    </Text>
  );
}
