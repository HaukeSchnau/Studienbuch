import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import type { ReactNode } from "react";

/** Why a screen shows nothing, or no way to add something, in a card. */
export function Notice({
  title,
  text,
  action,
}: {
  readonly title: string;
  readonly text: string;
  readonly action?: ReactNode;
}) {
  const { color } = Theme.useTheme();

  return (
    <Card padded accessibilityLiveRegion="polite">
      <Text variant="headline" weight="bold">
        {title}
      </Text>
      <Text variant="callout" style={{ color: color.inkSoft }}>
        {text}
      </Text>
      {action}
    </Card>
  );
}

/** What a screen of the notebook's encrypted `content`, such as "Deine Noten", says while locked. */
export const locked = (content: string) => ({
  title: "Dein Notizbuch ist gesperrt",
  text: `${content} sind verschlüsselt. Entsperr dein Notizbuch, dann stehen sie hier.`,
});
